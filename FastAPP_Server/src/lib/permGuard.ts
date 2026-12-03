import type { NextFunction, Request, Response } from 'express'
import { one } from '../db'
import { ApiError } from '../http'
import { normalizePerms, type Permission } from './perms'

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
 * 路径 → 权限点。挂一次，管住整片 admin 接口，不用在每个路由上写一遍。
 * GET 要 read、写操作要 write；表里没写的权限点（如 finance:write）一律按 read。
 */
const AREA: Array<[RegExp, string]> = [
  [/^\/orders/, 'order'],
  [/^\/schedules/, 'schedule'],
  [/^\/equipment/, 'device'],
  [/^\/coupons/, 'coupon'],
  [/^\/content/, 'content'],
  [/^\/photos/, 'content'],
  [/^\/studio/, 'content'],
  [/^\/stats/, 'finance'],
]

export async function permByPath(req: Request, _res: Response, next: NextFunction): Promise<void> {
 try {
  if (!req.user) return next()
  const area = AREA.find(([re]) => re.test(req.path))
  if (!area) return next()
  const write = req.method !== 'GET' && req.method !== 'HEAD'
  const key = (write ? `${area[1]}:write` : `${area[1]}:read`) as Permission
  const state = await load(req.user.id)
  if (state.disabled) throw ApiError.forbidden('这个账号已停用', 'ACCOUNT_DISABLED')
  // 'finance:write' 这种不存在的点，退回读权限，不要因为映射缺项就放行或全拦
  const effective = state.perms.has(key) || (write && state.perms.has(`${area[1]}:read` as Permission))
  if (area[1] === 'finance' ? !state.perms.has('finance:read') : !effective) {
    throw ApiError.forbidden(`没有「${key}」权限`, 'NO_PERMISSION')
  }
  next()
 } catch (e) {
  // 中间件自己出错不能让进程崩：交给统一错误处理
  next(e as Error)
 }
}
