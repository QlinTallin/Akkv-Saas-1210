/**
 * 格式化与日期工具 —— 纯函数，无平台 API，可被小程序 / RN / Web 共用。
 * 全部日期以 'YYYY-MM-DD' 字符串进出，内部统一用本地时间构造 Date，避免 UTC 偏移。
 */

const pad = (n: number) => String(n).padStart(2, '0')

/** 分 → 展示字符串，例如 129900 → '¥1,299'；有角分时保留两位 */
export function formatMoney(cents: number, opts: { decimals?: boolean; symbol?: boolean } = {}): string {
  const { decimals = false, symbol = true } = opts
  const yuan = (cents ?? 0) / 100
  const hasFraction = Math.round(yuan * 100) % 100 !== 0
  const text = yuan.toLocaleString('zh-CN', {
    minimumFractionDigits: decimals || hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  })
  return symbol ? `¥${text}` : text
}

/** 分 → 纯数字字符串（用于输入框回填） */
export function centsToYuanText(cents: number): string {
  return String(Math.round((cents ?? 0) / 100))
}

/** 元字符串 → 分，非法输入返回 0 */
export function yuanTextToCents(text: string): number {
  const n = Number.parseFloat(String(text).replace(/[^\d.]/g, ''))
  return Number.isFinite(n) ? Math.round(n * 100) : 0
}

export function parseDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y, (m ?? 1) - 1, d ?? 1)
}

export function toDateStr(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function todayStr(): string {
  return toDateStr(new Date())
}

export function addDays(dateStr: string, days: number): string {
  const d = parseDate(dateStr)
  d.setDate(d.getDate() + days)
  return toDateStr(d)
}

export function addMonths(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

export function monthOf(dateStr: string): string {
  return dateStr.slice(0, 7)
}

export function daysInMonth(monthKey: string): number {
  const [y, m] = monthKey.split('-').map(Number)
  return new Date(y, m, 0).getDate()
}

/** 0=周一 … 6=周日（中国习惯，日历从周一开始） */
export function weekdayIndex(dateStr: string): number {
  return (parseDate(dateStr).getDay() + 6) % 7
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

export const WEEKDAY_HEADERS = WEEKDAYS.map(w => `周${w}`)

export function weekdayCN(dateStr: string): string {
  return `周${WEEKDAYS[weekdayIndex(dateStr)]}`
}

/** '2026-11-28' → '11月28日' */
export function formatDateCN(dateStr: string): string {
  const [, m, d] = String(dateStr).slice(0, 10).split('-')
  return `${Number(m)}月${Number(d)}日`
}

/** '2026-11-28' → '2026年11月28日' */
export function formatDateFullCN(dateStr: string): string {
  // 传进来的可能是 ISO 时间串（2026-12-05T13:00:00.000Z），先截成日期部分
  const [y, m, d] = String(dateStr).slice(0, 10).split('-')
  return `${y}年${Number(m)}月${Number(d)}日`
}

/** '2026-11' → '2026年11月' */
export function formatMonthCN(monthKey: string): string {
  const [y, m] = monthKey.split('-')
  return `${y}年${Number(m)}月`
}

/** 相对今天的友好描述：今天 / 明天 / 11月28日 */
export function friendlyDate(dateStr: string): string {
  const today = todayStr()
  if (dateStr === today) return '今天'
  if (dateStr === addDays(today, 1)) return '明天'
  if (dateStr === addDays(today, 2)) return '后天'
  return formatDateCN(dateStr)
}

export function maskPhone(phone?: string): string {
  if (!phone || phone.length < 7) return phone ?? ''
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`
}

export const isPhone = (v: string) => /^1[3-9]\d{9}$/.test(v)

/** 时段时长文案：'14:00'~'15:30' → '1.5 小时' */
export function durationText(start: string, end: string): string {
  const [sh, sm] = start.split(':').map(Number)
  const [eh, em] = end.split(':').map(Number)
  const minutes = eh * 60 + em - (sh * 60 + sm)
  if (minutes <= 0) return ''
  const hours = minutes / 60
  return Number.isInteger(hours) ? `${hours} 小时` : `${hours.toFixed(1)} 小时`
}

// ---------- 常用别名（页面与组件统一用这几个短名） ----------

/** '2026-11-28' → '11月28日' */
export const formatDate = formatDateCN

/** '2026-11-28' → '2026年11月28日'；带时间的字符串原样返回日期部分 */
export const formatDateTime = formatDateFullCN

/**
 * 订单留言时间：服务端 DATETIME(3) 字符串 → 聊天气泡旁的短时间。
 * '2026-12-06 17:15:04.123' → '今天 17:15' / '昨天 09:02' / '12-06 17:15' / 跨年则带年份。
 * 不用 relative 秒数：订单沟通的节奏是小时/天级，精确到分钟就够。
 */
export function formatMessageTime(value: string): string {
  const text = String(value ?? '')
  const datePart = text.slice(0, 10)
  const timePart = text.slice(11, 16)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart) || !/^\d{2}:\d{2}$/.test(timePart)) return text
  const today = todayStr()
  if (datePart === today) return `今天 ${timePart}`
  if (datePart === addDays(today, -1)) return `昨天 ${timePart}`
  const [, m, d] = datePart.split('-')
  return datePart.slice(0, 4) === today.slice(0, 4) ? `${m}-${d} ${timePart}` : `${datePart} ${timePart}`
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** 两个日期相差多少天（b - a），同一天为 0 */
export function diffDays(a: string, b: string): number {
  const ms = parseDate(b).getTime() - parseDate(a).getTime()
  return Math.round(ms / 86400000)
}
