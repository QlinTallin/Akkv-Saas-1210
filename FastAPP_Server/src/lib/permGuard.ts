import type { NextFunction, Request, Response } from 'express'
import { one } from '../db'
import { ApiError } from '../http'
import { PERMISSIONS, normalizePerms, type Permission } from './perms'

interface Cached {
  at: number
  perms: Set<string>
  disabled: boolean
}

const cache = new Map<string, Cached>()
const TTL = 30_000

async function load(userId: string): Promise<Cached> {
  const hit = cache.get(userId)
  if (hit && Date.now() - hit.at < TTL) return hit
  const row = await one<{ role: string; permissions: unknown; disabled: number }>(
    'SELECT role, permissions, disabled FROM users WHERE id = ?',
    [userId],
  )
  const fresh: Cached = {
    at: Date.now(),
    perms: new Set(row ? normalizePerms(row.permissions, row.role) : []),
    disabled: Boolean(row?.disabled),
  }
  cache.set(userId, fresh)
  return fresh
}

/** 改了权限要立刻生效，别等 30 秒 */
export function forgetPerms(userId: string): void {
  cache.delete(userId)
}

export function requirePermission(perm: Permission) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const user = req.user
    if (!user) throw ApiError.unauthorized('请先登录', 'NO_AUTH')
    const state = await load(user.id)
    if (state.disabled) throw ApiError.forbidden('这个账号已停用', 'ACCOUNT_DISABLED')
    if (!state.perms.has(perm)) {
      throw ApiError.forbidden(`没有「${perm}」权限，找店长开一下`, 'NO_PERMISSION')
    }
    next()
  }
}

/**
 * 路径 → 权限域。挂一次，管住整片 admin 接口，不用在每个路由上写一遍。
 *
 * 注意：除了 orders，其它域只有 write 点没有 read 点（schedule:write、
 * device:write……），所以读请求要退回 write 点 —— 能改的人才能看。
 */
const AREA: Array<[RegExp, string]> = [
  [/^\/(orders|backfill)/, 'order'],
  [/^\/(schedules|schedule-day|schedule-days|schedule-templates|windows)/, 'schedule'],
  [/^\/equipment/, 'device'],
  [/^\/coupons/, 'coupon'],
  [/^\/(content|photos|studio|comic-cons|prefs|settings|mail-config)/, 'content'],
  // 备份导入/恢复会整库覆盖业务数据，按"改内容"的高危写操作处理（审计第 3 条）：
  // 之前没登记 → 写请求 fail-closed 直接把店长也挡在门外。
  [/^\/(backup|restore)/, 'content'],
  [/^\/stats/, 'finance'],
  [/^\/staff/, 'staff'],
]

const READ_ELSE = ['schedule', 'device', 'coupon', 'content', 'staff']

export type PermDecision = { permission: Permission } | { deny: true } | null

/**
 * 纯函数：算出这次请求需要什么权限。
 *  - null：读请求且不在权限表里 → 放行（admin 的 GET /diag 之类）
 *  - {deny:true}：**写请求但没登记权限域 → 默认拒绝**（fail closed）
 *
 * 旧实现 `if (!area) return next()`，等于所有没列出的写操作全部放行 ——
 * 以后新加一个 `POST /api/admin/危险操作` 忘了登记就自动裸奔。
 */
export function permForPath(method: string, path: string): PermDecision {
  const write = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS'
  const area = AREA.find(([re]) => re.test(path))
  if (!area) return write ? { deny: true } : null
  const name = area[1] as string

  if (name === 'finance') return { permission: 'finance:read' }

  if (write) return { permission: `${name}:write` as Permission }
  const read = `${name}:read`
  if ((PERMISSIONS as readonly string[]).includes(read)) return { permission: read as Permission }
  // schedule/device/coupon/content/staff 只有 write 点：能改就能看
  if (READ_ELSE.includes(name)) return { permission: `${name}:write` as Permission }
  return write ? { deny: true } : null
}

export async function permByPath(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) return next()
    const decision = permForPath(req.method, req.path)
    if (!decision) return next()
    if ('deny' in decision) {
      throw ApiError.forbidden(
        '这个写接口没有登记权限点，已默认拒绝（请在 permGuard 的 AREA 里登记）',
        'UNMAPPED_WRITE',
      )
    }
    const state = await load(req.user.id)
    if (state.disabled) throw ApiError.forbidden('这个账号已停用', 'ACCOUNT_DISABLED')
    if (!state.perms.has(decision.permission)) {
      throw ApiError.forbidden(`没有「${decision.permission}」权限`, 'NO_PERMISSION')
    }
    next()
  } catch (e) {
    // 中间件自己出错不能让进程崩：交给统一错误处理
    next(e as Error)
  }
}
