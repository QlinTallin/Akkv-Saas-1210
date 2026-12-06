/**
 * 「我的」账号自助接口（商家账号本人操作，requireMerchant）。
 *
 * 目前只有一项：收件邮箱。手机端「我的 → 我的收件邮箱」调 PUT /api/me/email，
 * 桌面端员工页则是店长代改（POST /api/admin/staff/:id/email）。
 * 两条路写的是同一个 users.email 字段，新订单通知邮件按它找收件人。
 */
import { Router } from 'express'
import { z } from 'zod'
import { requireAuth, requireMerchant } from '../auth'
import { exec, one } from '../db'
import { ApiError, h, ok } from '../http'
import { EMAIL_RE } from '../lib/mail'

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
