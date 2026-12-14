import { ApiError } from '../http'

/**
 * 短信验证码规则（审计第三轮第 1 条）：5 分钟有效、一次性、连续错 5 次锁 10 分钟。
 *
 * 纯规则，不碰数据库：路由把 DB 侧算好的 locked / expired 布尔喂进来，
 * 这里只决定"这次输入算过还是算错、错几次该锁"，方便单测覆盖边界。
 *
 * 为什么要锁：绑定手机号等于把账号身份换成另一条手机号，如果不限次数，
 * 6 位数字验证码在 5 分钟内是可以被爆破的（尤其绑定接口以前根本不要码）。
 */
export const PHONE_CODE_TTL_MINUTES = 5
export const PHONE_CODE_MAX_ATTEMPTS = 5
export const PHONE_CODE_LOCK_MINUTES = 10

export interface PhoneCodeRow {
  code: string
  attempts: number
  /** DB 侧算好：locked_until IS NOT NULL AND locked_until > NOW(3) */
  locked: number | boolean | null
  /** DB 侧算好：expires_at <= NOW(3) */
  expired: number | boolean | null
}

export type PhoneCodeVerdict =
  | { kind: 'ok' }
  | { kind: 'not_sent' }
  | { kind: 'locked' }
  | { kind: 'expired' }
  | { kind: 'wrong'; attempts: number; lock: boolean }

export function checkPhoneCode(row: PhoneCodeRow | null, input: string): PhoneCodeVerdict {
  if (!row) return { kind: 'not_sent' }
  // 锁定优先：锁定期内即使输对也不放行，否则锁等于没有
  if (row.locked) return { kind: 'locked' }
  if (row.expired) return { kind: 'expired' }
  // 兼容老数据：locked_until 列是后加的，历史行 attempts 已到 5 但没锁标记
  if (row.attempts >= PHONE_CODE_MAX_ATTEMPTS) return { kind: 'locked' }
  const attempts = row.attempts + 1
  if (row.code !== input.trim()) return { kind: 'wrong', attempts, lock: attempts >= PHONE_CODE_MAX_ATTEMPTS }
  return { kind: 'ok' }
}

/** 失败 → 统一的 400（调用方负责先把 attempts / locked_until 落库） */
export function phoneCodeError(verdict: Exclude<PhoneCodeVerdict, { kind: 'ok' }>): ApiError {
  switch (verdict.kind) {
    case 'not_sent':
      return ApiError.badRequest('请先获取验证码', 'CODE_NOT_SENT')
    case 'locked':
      return ApiError.badRequest('验证码连续输错太多次，请 10 分钟后再试', 'TOO_MANY_ATTEMPTS')
    case 'expired':
      return ApiError.badRequest('验证码已过期，请重新获取', 'CODE_EXPIRED')
    case 'wrong':
      return ApiError.badRequest('验证码不正确', 'CODE_WRONG')
  }
}
