/** 金额一律用「分」在网络和内存里流转，只在显示时转成元 */
export function yuan(cents: number): string {
  const v = (cents ?? 0) / 100
  const fixed = Number.isInteger(v) ? String(v) : v.toFixed(2)
  return `¥${Number(fixed).toLocaleString('zh-CN')}`
}

export function yuanPlain(cents: number): string {
  const v = (cents ?? 0) / 100
  return Number.isInteger(v) ? String(v) : v.toFixed(2)
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六']

/** '2026-12-04' → '12月4日 周四' */
export function dateLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  if (!y || !m || !d) return date
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return `${m}月${d}日 周${WEEK[wd]}`
}

/** '2026-12-04' → '12.04' */
export function shortDate(date: string): string {
  return date.slice(5).replace('-', '.')
}

/** '14:00:00' → '14:00' */
export function hhmm(t: string): string {
  return t.slice(0, 5)
}

export function todayStr(): string {
  const now = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

export function addDays(date: string, delta: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + delta))
  const p = (n: number) => String(n).padStart(2, '0')
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`
}

export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`
}

export function monthTitle(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${y}年${m}月`
}

/** 当月日历格子：前面补 0 表示上个月的占位 */
export function calendarCells(month: string): { date: string; day: number }[] {
  const [y, m] = month.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1, 1))
  const lead = first.getUTCDay()
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const cells: { date: string; day: number }[] = []
  for (let i = 0; i < lead; i += 1) cells.push({ date: '', day: 0 })
  for (let d = 1; d <= days; d += 1) {
    cells.push({ date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, day: d })
  }
  return cells
}

export function weekdayHeaders(): string[] {
  return ['日', '一', '二', '三', '四', '五', '六']
}
