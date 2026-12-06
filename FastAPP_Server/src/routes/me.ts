/**
 * 「我的」账号自助接口（商家账号本人操作，requireMerchant）。
 *
 * 三项：
 *   1. PUT  /api/me/email    收件邮箱（新订单通知地址）。手机端「我的 → 我的收件邮箱」；
 *                            桌面端员工页则是店长代改（POST /api/admin/staff/:id/email）。
 *   2. PATCH /api/me/profile 改昵称（1–20 字），返回更新后的 me。
 *   3. POST /api/me/password 设置/修改登录密码（scrypt 哈希）。首次只需 newPassword；
 *                            已设置过必须带 oldPassword 且校验通过。
 *
 * 登录本身仍是「手机号 + 短信验证码」为主，密码登录是并存的可选路径
 * （POST /api/auth/phone-password，见 src/routes/auth.ts）。
 */
import { Router } from 'express'
import { z } from 'zod'
import { requireAuth, requireMerchant } from '../auth'
import { exec, one } from '../db'
import { ApiError, h, ok } from '../http'
import { findById, toUser } from './auth'
import { EMAIL_RE } from '../lib/mail'
import { hashPassword, verifyPassword } from '../lib/password'

export const meRouter = Router()

meRouter.use(requireAuth, requireMerchant)

const EMAIL_BODY = z.object({
  email: z
    .string()
    .trim()
    .max(160, '邮箱太长')
    .refine((v) => v === '' || EMAIL_RE.test(v), '邮箱格式不正确'),
})

/** PUT /api/me/email { email } → 绑/改/清空（传空字符串）自己的收件邮箱 */
meRouter.put(
  '/email',
  h(async (req, res) => {
    const { email } = EMAIL_BODY.parse(req.body ?? {})
    if (email) {
      const dup = await one<{ id: string }>(
        `SELECT id FROM users
          WHERE email = ? AND id <> ? AND disabled = 0 AND role IN ('admin','photographer')
          LIMIT 1`,
        [email, req.user!.id],
      )
      if (dup) throw ApiError.conflict('这个邮箱已经绑在另一个账号上了', 'EMAIL_TAKEN')
    }
    await exec('UPDATE users SET email = ? WHERE id = ?', [email || null, req.user!.id])
    ok(res, { email: email || null })
  }),
)

// ------------------------------------------------------------
// PATCH /api/me/profile { nickname } → 改昵称，返回更新后的 me
// ------------------------------------------------------------
const PROFILE_BODY = z.object({
  nickname: z
    .string()
    .trim()
    .min(1, '昵称不能为空')
    .max(20, '昵称最多 20 个字'),
})

meRouter.patch(
  '/profile',
  h(async (req, res) => {
    const { nickname } = PROFILE_BODY.parse(req.body ?? {})
    await exec('UPDATE users SET nickname = ? WHERE id = ?', [nickname, req.user!.id])
    const user = await findById(req.user!.id)
    if (!user) throw ApiError.unauthorized('用户不存在', 'USER_NOT_FOUND')
    ok(res, toUser(user))
  }),
)

// ------------------------------------------------------------
// POST /api/me/password { oldPassword?, newPassword } → 设置/修改登录密码
//
// - 首次设置（users.password_hash 为 NULL）：只需要 newPassword（6–32 位）
// - 已设置过：必须带 oldPassword 且校验通过，否则 401 BAD_CREDENTIALS
// - 哈希格式 scrypt$salt$hash，见 src/lib/password.ts；不引第三方依赖
// ------------------------------------------------------------
const PASSWORD_BODY = z.object({
  oldPassword: z.string().max(64, '原密码太长').optional(),
  newPassword: z
    .string()
    .min(6, '新密码至少 6 位')
    .max(32, '新密码最多 32 位'),
})

meRouter.post(
  '/password',
  h(async (req, res) => {
    const { oldPassword, newPassword } = PASSWORD_BODY.parse(req.body ?? {})
    const row = await one<{ password_hash: string | null }>(
      'SELECT password_hash FROM users WHERE id = ? LIMIT 1',
      [req.user!.id],
    )
    const stored = row?.password_hash ?? null
    if (stored) {
      if (!oldPassword) throw ApiError.badRequest('请先填写原密码', 'OLD_PASSWORD_REQUIRED')
      if (!verifyPassword(oldPassword, stored)) {
        throw ApiError.unauthorized('原密码不正确', 'BAD_CREDENTIALS')
      }
      if (verifyPassword(newPassword, stored)) {
        throw ApiError.badRequest('新密码不能和原密码相同', 'SAME_PASSWORD')
      }
    }
    await exec('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(newPassword), req.user!.id])
    ok(res, { ok: true, hasPassword: true })
  }),
)
