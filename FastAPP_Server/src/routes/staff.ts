/**
 * 员工与权限。只有店长（admin）能进。
 *
 * 设计师 / 摄影师的账号不是"另一套用户表"，就是 users 里 role=photographer 的那些人 ——
 * 这样他们的单、排期、设备确认天然挂在同一个 photographer 字段上，不用做映射表。
 */
import { Router } from 'express'
import { z } from 'zod'
import { requireAdmin, requireMerchant, requireAuth } from '../auth'
import { exec, one, query } from '../db'
import { ApiError, h, ok } from '../http'
import { newId } from '../lib/id'
import { forgetPerms } from '../lib/permGuard'
import { EMAIL_RE } from '../lib/mail'
import { PERMISSIONS, ROLE_DEFAULTS, labelOf, normalizePerms, type Permission } from '../lib/perms'

export const staffRouter = Router()

staffRouter.use(requireAuth, requireMerchant, requireAdmin)

interface StaffRow {
  id: string
  name: string
  phone: string
  role: string
  title: string | null
  photographer: string | null
  permissions: unknown
  disabled: number
  email: string | null
  last_login_at: string | null
  created_at: string
}

function mapStaff(r: StaffRow) {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone,
    role: r.role,
    title: r.title,
    photographer: r.photographer,
    permissions: normalizePerms(r.permissions, r.role),
    disabled: Boolean(r.disabled),
    // 收件邮箱：新订单通知邮件的收件人（桌面端员工页可改，手机端本人也能改）
    email: r.email ?? null,
    lastLoginAt: r.last_login_at,
    createdAt: r.created_at,
  }
}

/** GET /api/admin/staff → 同事列表 + 可选权限点 */
staffRouter.get(
  '/',
  h(async (_req, res) => {
    const rows = await query<StaffRow>(
      `SELECT id, nickname AS name, phone, role, title, photographer, permissions, disabled, email, last_login_at, created_at
         FROM users WHERE role IN ('admin','photographer') ORDER BY role = 'admin' DESC, created_at`,
    )
    ok(res, {
      staff: rows.map(mapStaff),
      permissions: PERMISSIONS.map((p) => ({ value: p, label: labelOf(p as Permission) })),
      photographers: await query<{ value: string; name: string }>('SELECT value, label AS name FROM photographers WHERE active = 1 ORDER BY sort'),
      defaults: ROLE_DEFAULTS,
    })
  }),
)

const CREATE = z.object({
  photographer: z.string().trim().max(24).nullable().optional(),
  name: z.string().trim().min(1).max(24),
  phone: z.string().trim().regex(/^1\d{10}$/, '手机号要 11 位'),
  role: z.enum(['admin', 'photographer']).default('photographer'),
  title: z.string().trim().max(32).optional(),
  permissions: z.array(z.string()).optional(),
})

/** POST /api/admin/staff → 建一个附属账号（用手机号 + 验证码登录） */
staffRouter.post(
  '/',
  h(async (req, res) => {
    const body = CREATE.parse(req.body)
    const exists = await one<{ id: string; role: string }>('SELECT id, role FROM users WHERE phone = ?', [body.phone])
    if (exists) {
      throw ApiError.badRequest(
        exists.role === 'customer' ? '这个手机号是客户账号，换个号给员工用' : '这个手机号已经有账号了',
        'PHONE_TAKEN',
      )
    }
    const id = newId()
    const perms = normalizePerms(body.permissions ?? ROLE_DEFAULTS[body.role], body.role)
    await exec(
      `INSERT INTO users (id, nickname, phone, role, title, photographer, permissions, disabled)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
      [id, body.name, body.phone, body.role, body.title ?? null, body.photographer ?? null, JSON.stringify(perms)],
    )
    const row = await one<StaffRow>(
      `SELECT id, nickname AS name, phone, role, title, photographer, permissions, disabled, email, last_login_at, created_at FROM users WHERE id = ?`,
      [id],
    )
    ok(res, mapStaff(row!))
  }),
)

const PATCH = z.object({
  photographer: z.string().trim().max(24).nullable().optional(),
  name: z.string().trim().min(1).max(24).optional(),
  title: z.string().trim().max(32).nullable().optional(),
  role: z.enum(['admin', 'photographer']).optional(),
  permissions: z.array(z.string()).optional(),
  disabled: z.boolean().optional(),
})

/** PATCH /api/admin/staff/:id → 改名字/角色/权限/停用 */
staffRouter.patch(
  '/:id',
  h(async (req, res) => {
    const body = PATCH.parse(req.body)
    const target = await one<StaffRow>(
      `SELECT id, nickname AS name, phone, role, title, photographer, permissions, disabled, email, last_login_at, created_at FROM users WHERE id = ?`,
      [req.params.id],
    )
    if (!target) throw ApiError.notFound('没有这个账号', 'NO_STAFF')

    const role = body.role ?? target.role
    const isLastAdmin =
      target.role === 'admin' &&
      (role !== 'admin' || body.disabled === true) &&
      (await one<{ n: number }>(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0 AND id <> ?`, [
        target.id,
      ]))!.n === 0
    if (isLastAdmin) throw ApiError.badRequest('至少要留一个可用的店长账号', 'LAST_ADMIN')

    const perms =
      body.permissions !== undefined ? normalizePerms(body.permissions, role) : normalizePerms(target.permissions, role)

    await exec(
      `UPDATE users SET nickname = COALESCE(?, nickname), title = ?, role = ?, photographer = ?, permissions = ?, disabled = ? WHERE id = ?`,
      [
        body.name ?? null,
        body.title === undefined ? target.title : body.title,
        role,
        body.photographer === undefined ? target.photographer : body.photographer,
        JSON.stringify(perms),
        body.disabled === undefined ? target.disabled : body.disabled ? 1 : 0,
        target.id,
      ],
    )
    forgetPerms(target.id)
    const row = await one<StaffRow>(
      `SELECT id, nickname AS name, phone, role, title, photographer, permissions, disabled, email, last_login_at, created_at FROM users WHERE id = ?`,
      [target.id],
    )
    ok(res, mapStaff(row!))
  }),
)

/**
 * POST /api/admin/staff/:id/email { email } → 店长代改某账号的收件邮箱。
 *
 * 摄影师本人改自己走手机端 PUT /api/me/email；两条路写同一个 users.email，
 * 新订单通知邮件按「该单摄影师的 email」找收件人（见 src/lib/mail.ts）。
 * 传空字符串 = 清空绑定。同一邮箱只允许一个未停用的商家账号占用。
 */
const EMAIL_BODY = z.object({
  email: z
    .string()
    .trim()
    .max(160, '邮箱太长')
    .refine((v) => v === '' || EMAIL_RE.test(v), '邮箱格式不正确'),
})

staffRouter.post(
  '/:id/email',
  h(async (req, res) => {
    const { email } = EMAIL_BODY.parse(req.body ?? {})
    const target = await one<{ id: string; role: string }>(
      'SELECT id, role FROM users WHERE id = ? LIMIT 1',
      [req.params.id],
    )
    if (!target) throw ApiError.notFound('没有这个账号', 'NO_STAFF')
    if (target.role !== 'admin' && target.role !== 'photographer') {
      throw ApiError.badRequest('只有员工账号能绑定收件邮箱', 'NOT_STAFF')
    }
    if (email) {
      const dup = await one<{ id: string }>(
        `SELECT id FROM users
          WHERE email = ? AND id <> ? AND disabled = 0 AND role IN ('admin','photographer')
          LIMIT 1`,
        [email, target.id],
      )
      if (dup) throw ApiError.conflict('这个邮箱已经绑在另一个账号上了', 'EMAIL_TAKEN')
    }
    await exec('UPDATE users SET email = ? WHERE id = ?', [email || null, target.id])
    const row = await one<StaffRow>(
      `SELECT id, nickname AS name, phone, role, title, photographer, permissions, disabled, email, last_login_at, created_at FROM users WHERE id = ?`,
      [target.id],
    )
    ok(res, mapStaff(row!))
  }),
)

/** DELETE /api/admin/staff/:id → 删掉一个停用的附属账号（订单不动，photographer 值仍能对上人） */
staffRouter.delete(
  '/:id',
  h(async (req, res) => {
    if (req.params.id === req.user!.id) throw ApiError.badRequest('不能删自己的账号', 'SELF')
    const target = await one<{ id: string; role: string; disabled: number }>(
      'SELECT id, role, disabled FROM users WHERE id = ?',
      [req.params.id],
    )
    if (!target) throw ApiError.notFound('没有这个账号', 'NO_STAFF')
    if (target.role === 'admin') {
      const n = (await one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0 AND id <> ?`,
        [target.id],
      ))!.n
      if (n === 0) throw ApiError.badRequest('至少要留一个可用的店长账号', 'LAST_ADMIN')
    }
    if (!target.disabled) throw ApiError.badRequest('先停用再删除', 'NOT_DISABLED')
    await exec('DELETE FROM users WHERE id = ?', [target.id])
    forgetPerms(target.id)
    ok(res, { ok: true })
  }),
)
