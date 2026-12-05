/**
 * 平台后台接口：给"卖软件的人"用，不是给工作室店长用。
 *
 * 现在只做四件事：
 *   1. 平台账号登录（手机号 + 验证码；开发环境用固定码）
 *   2. 看租户列表：买了哪个版本、四个额度用了多少
 *   3. 改某个租户的套餐 / 额度覆盖 / 暂停
 *   4. 操作留痕
 *
 * 不做的事：不做开票、不做支付通道、不做合同管理 —— 这些在自用阶段手工记账更省事。
 * 前端（销售后台页面）等 Windows 端 debug 完再一起做，接口先就位。
 */
import { Router } from 'express'
import { z } from 'zod'
import { exec, one, query } from '../db'
import { config } from '../config'
import { ApiError, h, ok } from '../http'
import { newId } from '../lib/id'
import { PLAN_IDS, PLAN_LABELS, PLAN_PRESETS, isPlanId, limitsOf } from '../lib/plans'
import { allTenants, getTenant, quotaReport, refreshCounters } from '../lib/quota'
import { requirePlatform, requirePlatformOwner, signPlatformToken, type PlatformRole } from '../platformAuth'
import { FailureLock } from '../lib/rateLimit'

export const platformRouter = Router()

// ------------------------------------------------------------
// 登录
// ------------------------------------------------------------
const LOGIN_BODY = z.object({
  phone: z.string().min(6).max(20),
  code: z.string().min(4).max(8),
})

/**
 * 同一手机号连续 5 次登录失败锁 5 分钟。
 * 固定验证码 1234 只在 devLogin 开启时生效；默认关闭后，暴力猜码这条路
 * 本来就断了，但内网开着 DEV_LOGIN 时仍需要计数，防止有人拿固定码一直试
 * 不同手机号（枚举平台账号 / 撞库）。
 */
const loginLock = new FailureLock(5, 5 * 60_000)

platformRouter.post(
  '/login',
  h(async (req, res) => {
    const b = LOGIN_BODY.parse(req.body)

    // 真实短信还没接：开发环境只认固定码，生产环境明确报"未开通"，别假装成功
    if (!config.devLogin) {
      throw new ApiError(501, '平台短信登录尚未接通（需要先接入短信服务商）', 'SMS_NOT_CONFIGURED')
    }

    const lockedMs = loginLock.lockedFor(b.phone)
    if (lockedMs > 0) {
      const minutes = Math.ceil(lockedMs / 60_000)
      throw new ApiError(429, `验证码错误次数过多，请 ${minutes} 分钟后再试`, 'LOGIN_LOCKED')
    }

    const expect = process.env.DEV_SMS_CODE ?? '1234'
    if (b.code !== expect) {
      loginLock.fail(b.phone)
      throw ApiError.badRequest('验证码不对', 'CODE_INVALID')
    }

    const row = await one<{ id: string; phone: string; name: string; role: PlatformRole; status: string }>(
      'SELECT id, phone, name, role, status FROM platform_users WHERE phone = ? LIMIT 1',
      [b.phone],
    )
    if (!row) {
      loginLock.fail(b.phone)
      throw ApiError.forbidden('这个手机号不是平台账号', 'NOT_PLATFORM_USER')
    }
    if (row.status !== 'active') throw ApiError.forbidden('该平台账号已停用', 'PLATFORM_USER_DISABLED')

    loginLock.reset(b.phone)
    await exec('UPDATE platform_users SET last_login_at = NOW() WHERE id = ?', [row.id])
    const user = { id: row.id, phone: row.phone, name: row.name, role: row.role }
    ok(res, { token: signPlatformToken(user), user })
  }),
)

platformRouter.get(
  '/me',
  requirePlatform,
  h(async (req, res) => {
    ok(res, { user: req.platformUser })
  }),
)

// ------------------------------------------------------------
// 版本定义（前端展示用，单一来源）
// ------------------------------------------------------------
platformRouter.get(
  '/plans',
  requirePlatform,
  h(async (_req, res) => {
    ok(
      res,
      PLAN_IDS.map((id) => ({
        id,
        label: PLAN_LABELS[id],
        limits: PLAN_PRESETS[id],
      })),
    )
  }),
)

// ------------------------------------------------------------
// 租户
// ------------------------------------------------------------
platformRouter.get(
  '/tenants',
  requirePlatform,
  h(async (_req, res) => {
    const rows = await allTenants()
    ok(
      res,
      rows.map((r) => ({
        id: r.tenant.id,
        name: r.tenant.name,
        status: r.tenant.status,
        plan: r.tenant.plan,
        planLabel: PLAN_LABELS[r.tenant.plan],
        limits: r.tenant.limits,
        trialEndsAt: r.tenant.trialEndsAt,
        expired: r.tenant.expired,
        usage: r.usage,
      })),
    )
  }),
)

platformRouter.get(
  '/tenants/:id/usage',
  requirePlatform,
  h(async (req, res) => {
    const id = req.params.id as string
    await getTenant(id) // 不存在时抛 404
    ok(res, await quotaReport(id))
  }),
)

platformRouter.post(
  '/tenants/:id/refresh-usage',
  requirePlatform,
  h(async (req, res) => {
    const id = req.params.id as string
    await getTenant(id)
    ok(res, { usage: await refreshCounters(id) })
  }),
)

const PATCH_BODY = z.object({
  plan: z.string().optional(),
  /** 传 null 表示"清掉覆盖，回到该版本预设" */
  limits: z.record(z.string(), z.unknown()).nullable().optional(),
  status: z.enum(['active', 'suspended']).optional(),
  note: z.string().max(255).nullable().optional(),
  trialEndsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
})

platformRouter.patch(
  '/tenants/:id',
  requirePlatform,
  requirePlatformOwner,
  h(async (req, res) => {
    const id = req.params.id as string
    const b = PATCH_BODY.parse(req.body)
    const before = await getTenant(id)

    if (b.plan !== undefined && !isPlanId(b.plan)) {
      throw ApiError.badRequest(`不认识的版本：${b.plan}`, 'UNKNOWN_PLAN')
    }

    // 版本/额度/试用期落在 tenant_plans（一行一租户），账号状态仍在 tenants。
    const planSets: string[] = []
    const planParams: unknown[] = []
    if (b.plan !== undefined) {
      planSets.push('plan = ?')
      planParams.push(b.plan)
    }
    if (b.limits !== undefined) {
      planSets.push('limits = ?')
      planParams.push(b.limits === null ? null : JSON.stringify(b.limits))
    }
    if (b.note !== undefined) {
      planSets.push('note = ?')
      planParams.push(b.note)
    }
    if (b.trialEndsAt !== undefined) {
      planSets.push('trial_ends_at = ?')
      planParams.push(b.trialEndsAt)
    }

    if (b.status !== undefined) {
      await exec('UPDATE tenants SET status = ? WHERE id = ?', [b.status, id])
    }

    if (planSets.length > 0) {
      // 先确保这一行存在，再更新 —— 老租户可能没有 tenant_plans 记录
      await exec('INSERT IGNORE INTO tenant_plans (tenant_id) VALUES (?)', [id])
      await exec(
        `UPDATE tenant_plans SET ${planSets.join(', ')} WHERE tenant_id = ?`,
        [...planParams, id],
      )
    }

    if (b.status === undefined && planSets.length === 0) {
      throw ApiError.badRequest('没有要改的字段', 'EMPTY_PATCH')
    }

    await exec(
      'INSERT INTO platform_audit (id, actor_id, actor_name, action, target, detail) VALUES (?,?,?,?,?,?)',
      [
        newId(),
        req.platformUser!.id,
        req.platformUser!.name || req.platformUser!.phone,
        b.plan !== undefined ? 'tenant.plan.change' : 'tenant.settings.change',
        id,
        JSON.stringify({ before: { plan: before.plan, limits: before.limits, status: before.status }, patch: b }),
      ],
    )

    const after = await getTenant(id)
    ok(res, {
      id: after.id,
      plan: after.plan,
      planLabel: PLAN_LABELS[after.plan],
      limits: after.limits,
      status: after.status,
      expired: after.expired,
      trialEndsAt: after.trialEndsAt,
    })
  }),
)

/** 校验一组覆盖值是否合法（前端提交前可以先问一次，也可以直接 PATCH 让它报错） */
platformRouter.post(
  '/limits/validate',
  requirePlatform,
  h(async (req, res) => {
    const b = z.object({ plan: z.string(), limits: z.record(z.string(), z.unknown()).nullable() }).parse(req.body)
    if (!isPlanId(b.plan)) throw ApiError.badRequest(`不认识的版本：${b.plan}`, 'UNKNOWN_PLAN')
    ok(res, { plan: b.plan, limits: limitsOf(b.plan, b.limits) })
  }),
)

// ------------------------------------------------------------
// 审计
// ------------------------------------------------------------
platformRouter.get(
  '/audit',
  requirePlatform,
  h(async (req, res) => {
    const limit = Math.min(200, Number(req.query.limit ?? 50) || 50)
    const rows = await query<{
      id: string
      actor_name: string
      action: string
      target: string
      detail: unknown
      created_at: string
    }>(
      `SELECT id, actor_name, action, target, detail, created_at
         FROM platform_audit ORDER BY created_at DESC LIMIT ?`,
      [limit],
    )
    ok(
      res,
      rows.map((r) => ({
        id: r.id,
        actorName: r.actor_name,
        action: r.action,
        target: r.target,
        detail: typeof r.detail === 'string' ? JSON.parse(r.detail) : r.detail,
        createdAt: r.created_at,
      })),
    )
  }),
)
