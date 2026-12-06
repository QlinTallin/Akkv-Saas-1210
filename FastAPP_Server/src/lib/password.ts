/**
 * 登录密码哈希（不引第三方依赖）。
 *
 * 存储格式：`scrypt$<salt hex>$<hash hex>`，salt 16 字节随机，hash 64 字节。
 * 用 Node 自带 crypto.scryptSync；校验用 timingSafeEqual，避免按字节比较泄露信息。
 * 数据库列：users.password_hash VARCHAR(100) NULL（见 scripts/migrate.ts 的 ensureColumns）。
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

const SALT_BYTES = 16
const KEY_BYTES = 64

/** 生成可入库的密码哈希串 */
export function hashPassword(password: string): string {
  const salt = randomBytes(SALT_BYTES)
  const hash = scryptSync(password, salt, KEY_BYTES)
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

/** 校验密码；没有设置过密码（null/空/格式不对）一律返回 false */
export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (!stored) return false
  const parts = stored.split('$')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  const salt = Buffer.from(parts[1], 'hex')
  const expected = Buffer.from(parts[2], 'hex')
  if (!salt.length || !expected.length) return false
  const actual = scryptSync(password, salt, expected.length)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
