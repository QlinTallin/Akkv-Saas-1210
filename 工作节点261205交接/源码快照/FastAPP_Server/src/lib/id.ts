import { randomBytes } from 'node:crypto'

/** 26 位有序 id：时间戳(8) + 随机(18)，比 UUID 短、可读、不会撞 */
const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'

export function newId(prefix = ''): string {
  const ts = Date.now().toString(36).padStart(8, '0').slice(-8)
  const buf = randomBytes(18)
  let rand = ''
  for (let i = 0; i < 18; i += 1) {
    rand += ALPHABET[(buf[i] ?? 0) % ALPHABET.length]
  }
  return (prefix + ts + rand).slice(0, 26)
}

/** 订单号：ORD + yyyyMMddHHmmss + 4 位随机（商户侧唯一，微信支付要求 ≤32 位字母数字） */
export function newOrderNo(now = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  const stamp =
    `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}` +
    `${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
  const rand = String(Math.floor(Math.random() * 10000)).padStart(4, '0')
  return `ORD${stamp}${rand}`
}

/** 6 位数字验证码 */
export function newSmsCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000))
}

/** 上传文件名：时间戳 + 随机 + 原扩展名 */
export function newFileName(original: string): string {
  const ext = (original.split('.').pop() ?? 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5)
  return `${Date.now()}-${randomBytes(6).toString('hex')}.${ext || 'bin'}`
}
