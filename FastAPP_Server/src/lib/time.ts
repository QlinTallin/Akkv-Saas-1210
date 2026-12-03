/**
 * 日期工具 —— 服务端统一按 Asia/Shanghai 计算。
 *
 * 服务器时区可能是 UTC（云主机默认），直接用 new Date().getDate() 会差 8 小时，
 * 表现是"北京时间早上 8 点前，系统还认为是昨天"。这里全部走一条路径，避免各处各写。
 */

const CN_OFFSET_MS = 8 * 60 * 60 * 1000

/** 把当前时刻平移到东八区的"墙上时间"，之后只用 getUTC* 读取 */
export function cnNow(): Date {
  return new Date(Date.now() + CN_OFFSET_MS)
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** 'YYYY-MM-DD' */
export function toDateStr(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
}

/** 'YYYY-MM-DD HH:mm:ss'（写库用，避免依赖 MySQL 的 NOW() 时区） */
export function toDateTimeStr(d: Date): string {
  return `${toDateStr(d)} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`
}

export function todayStr(): string {
  return toDateStr(cnNow())
}

/** 'YYYY-MM' 是否合法 */
export function isMonth(s: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(s)
}

/** 'YYYY-MM-DD' 是否合法（含真实日期校验） */
export function isDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const [y, m, d] = s.split('-').map(Number) as [number, number, number]
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** 该月所有日期字符串 */
export function datesOfMonth(month: string): string[] {
  const total = daysInMonth(month)
  return Array.from({ length: total }, (_, i) => `${month}-${pad2(i + 1)}`)
}

/** 星期几：0=周日 … 6=周六 */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function addDays(date: string, delta: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const dt = new Date(Date.UTC(y, m - 1, d + delta))
  return toDateStr(new Date(dt.getTime() + CN_OFFSET_MS))
}

/** date1 - date2 的天数差（date1 晚为正） */
export function diffDays(date1: string, date2: string): number {
  const a = Date.parse(`${date1}T00:00:00Z`)
  const b = Date.parse(`${date2}T00:00:00Z`)
  return Math.round((a - b) / 86_400_000)
}

/** "HH:mm" 比较，用于判断时段是否已过 */
export function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number) as [number, number]
  return (h || 0) * 60 + (m || 0)
}

/** 当前东八区的 'HH:mm' */
/** 在 HH:mm 上加分钟，越界按 24 小时取模（排期占位算 slotEnd 用） */
export function addMinutes(hhmm: string, delta: number): string {
  const total = minutesOf(hhmm) + delta
  const m = ((total % 1440) + 1440) % 1440
  return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`
}

export function nowHHmm(): string {
  const d = cnNow()
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
}
