/**
 * 平台账号的登录态。
 *
 * 和租户账号（src/auth.ts）刻意用两条独立的路：
 *   - 表不同（platform_users vs users）
 *   - 令牌里带 scope: 'platform'，租户的 requireAuth 不认它，平台的 requirePlatform 也不认租户令牌
 *   - 密钥共用（少一个配置项），但载荷互不兼容 —— 互相拿错令牌会直接 401
 *
 * 为什么要这么"麻烦"：平台账号能改别人的套餐、能暂停租户。如果和店长账号同域，
 * 一旦某个店长账号被提权或有越权 bug，整条平台链路就跟着失守。
 */
import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { config } from './config'
import { one } from './db'
import { ApiError } from './http'

export type PlatformRole = 'owner' | 'ops' | 'support'

export interface PlatformUser {
  id: string
  phone: string
  name: string
  role: PlatformRole
}

interface PlatformTokenPayload {
  sub: string
  scope: 'platform'
  role: PlatformRole
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      platformUser?: PlatformUser
    }
  }
}

export function signPlatformToken(user: PlatformUser): string {
  const payload: PlatformTokenPayload = { sub: user.id, scope: 'platform', role: user.role }
  return jwt.sign(payload, config.jwtSecret, { expiresIn: '7d' })
}

function verifyPlatformToken(token: string): PlatformTokenPayload {
  let payload: jwt.JwtPayload
  try {
    payload = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload
  } catch {
    throw ApiError.unauthorized('登录已过期，请重新登录', 'TOKEN_EXPIRED')
  }
  if (payload.scope !== 'platform') {
    throw ApiError.unauthorized('这不是平台账号的令牌', 'WRONG_SCOPE')
  }
  return payload as unknown as PlatformTokenPayload
}

function readToken(req: Request): string {
  const header = req.headers.authorization ?? ''
  const m = /^Bearer\s+(.+)$/i.exec(header)
  if (!m?.[1]) throw ApiError.unauthorized()
  return m[1]
}

export async function requirePlatform(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const payload = verifyPlatformToken(readToken(req))
    const row = await one<{ id: string; phone: string; name: string; role: PlatformRole; status: string }>(
      'SELECT id, phone, name, role, status FROM platform_users WHERE id = ? LIMIT 1',
      [payload.sub],
    )
    if (!row || row.status !== 'active') {
      throw ApiError.unauthorized('平台账号不存在或已停用', 'PLATFORM_USER_INVALID')
    }
    req.platformUser = { id: row.id, phone: row.phone, name: row.name, role: row.role }
    next()
  } catch (e) {
    next(e)
  }
}

/** 只有 owner 能改套餐、暂停租户；ops 能看，support 只读 */
export function requirePlatformOwner(req: Request, _res: Response, next: NextFunction): void {
  if (!req.platformUser) {
    next(ApiError.unauthorized())
    return
  }
  if (req.platformUser.role !== 'owner') {
    next(ApiError.forbidden('只有 owner 能改套餐与额度', 'NOT_PLATFORM_OWNER'))
    return
  }
  next()
}
