import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { config } from './config'
import { one } from './db'
import { ApiError } from './http'

export interface AuthUser {
  id: string
  role: 'admin' | 'photographer' | 'customer'
  photographer: string | null
  /** 绑定的手机号；游客 / 未绑手机号的账号为 null */
  phone: string | null
  /** true = 临时游客身份（只能浏览，不能下单/上传/看自己的订单） */
  isGuest: boolean
}

export interface TokenPayload {
  sub: string
  role: AuthUser['role']
  photographer: string | null
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser
    }
  }
}

export function signToken(user: AuthUser): string {
  const payload: TokenPayload = { sub: user.id, role: user.role, photographer: user.photographer }
  return jwt.sign(payload, config.jwtSecret, { expiresIn: config.jwtTtl as jwt.SignOptions['expiresIn'] })
}

export function verifyToken(token: string): TokenPayload {
  try {
    return jwt.verify(token, config.jwtSecret) as TokenPayload
  } catch {
    throw ApiError.unauthorized('登录已过期，请重新登录', 'TOKEN_EXPIRED')
  }
}

function readToken(req: Request): string {
  const header = req.headers.authorization ?? ''
  const m = /^Bearer\s+(.+)$/i.exec(header)
  if (!m?.[1]) throw ApiError.unauthorized()
  return m[1]
}

/** 必须登录；顺带从库里取一次 role，防止令牌被改过 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const payload = verifyToken(readToken(req))
    const row = await one<{
      id: string
      role: AuthUser['role']
      photographer: string | null
      phone: string | null
      is_guest: number
      disabled: number
    }>('SELECT id, role, photographer, phone, is_guest, disabled FROM users WHERE id = ? LIMIT 1', [payload.sub])
    if (!row) throw ApiError.unauthorized('用户不存在', 'USER_NOT_FOUND')
    // 停用的账号即使令牌还没过期（JWT_TTL 30 天）也必须立刻失效，
    // 否则离职的摄影师还能继续看客户手机号、改订单状态。
    if (row.disabled) throw ApiError.forbidden('这个账号已停用', 'ACCOUNT_DISABLED')
    req.user = {
      id: row.id,
      role: row.role,
      photographer: row.photographer,
      phone: row.phone,
      isGuest: Boolean(row.is_guest),
    }
    next()
  } catch (e) {
    next(e)
  }
}

/**
 * 可选登录：有 token 就带上用户，没有也放行（站点内容、排期、客片用）。
 *
 * 必须查库：以前只看 JWT 里的 role，被停用的账号拿着旧令牌还能继续
 * 走 publicRouter 里挂了 optionalAuth 的写接口（例如上传回调）。
 * 现在 disabled / 已删除的用户一律按未登录处理。
 */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization ?? ''
  if (!/^Bearer\s+.+/i.test(header)) {
    next()
    return
  }
  try {
    const payload = verifyToken(readToken(req))
    const row = await one<{
      id: string
      role: AuthUser['role']
      photographer: string | null
      phone: string | null
      is_guest: number
      disabled: number
    }>('SELECT id, role, photographer, phone, is_guest, disabled FROM users WHERE id = ? LIMIT 1', [payload.sub])
    if (row && !row.disabled) {
      req.user = {
        id: row.id,
        role: row.role,
        photographer: row.photographer,
        phone: row.phone,
        isGuest: Boolean(row.is_guest),
      }
    }
  } catch {
    // 令牌无效 / 用户停用都按未登录处理，不让公开接口因为一个坏 token 直接 401
  }
  next()
}

/**
 * 写操作前的身份门槛：游客 / 未绑手机号的账号必须先绑手机号。
 *
 * 产品决策：游客只能"看"（套系/客片/排期可用性）；下单、上传、看自己的
 * 订单都必须先绑定手机号升级成正式客户账号，否则订单归属无从谈起。
 * 商家（admin/photographer）不在此列。
 */
export function requirePhoneBound(req: Request, _res: Response, next: NextFunction): void {
  const user = req.user
  if (!user) {
    next(ApiError.unauthorized())
    return
  }
  if (user.role !== 'customer') {
    next()
    return
  }
  if (user.isGuest || !user.phone) {
    next(ApiError.forbidden('先绑定手机号再预约', 'LOGIN_REQUIRED'))
    return
  }
  next()
}

/** 商家端接口：admin 或 photographer */
export function requireMerchant(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    next(ApiError.unauthorized())
    return
  }
  if (req.user.role !== 'admin' && req.user.role !== 'photographer') {
    next(ApiError.forbidden('仅商家账号可操作', 'NOT_MERCHANT'))
    return
  }
  next()
}

/**
 * 店长专属接口：营业时间、定金比例、须知文案这类"改了影响全店"的配置。
 * 摄影师能看自己的排期和订单，但不能改全店规则。
 */
export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    next(ApiError.unauthorized())
    return
  }
  if (req.user.role !== 'admin') {
    next(ApiError.forbidden('这个功能需要店长权限，找店长开', 'NOT_ADMIN'))
    return
  }
  next()
}
