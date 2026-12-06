import type { Order } from './api'

/**
 * 交期承诺（派生值，不落库）
 *
 * 后端 GET /admin/orders 与 /orders 都会返回 deadlineState，桌面端只负责展示与
 * 计算「超期几天」。优先级与后端 src/lib/deadline.ts 保持一致：
 * overdue > change_requested > accepted > promised > none
 */
export type DeadlineState = 'none' | 'promised' | 'accepted' | 'overdue' | 'change_requested'

export const DEADLINE_META: Record<DeadlineState, { label: string; tone: string }> = {
  none: { label: '待确认', tone: 'muted' },
  promised: { label: '待客户确认', tone: 'warn' },
  accepted: { label: '客户已确认', tone: 'ok' },
  overdue: { label: '已超期', tone: 'danger' },
  change_requested: { label: '客户申请改期', tone: 'warn' },
}

export function deadlineMeta(state?: string | null): { label: string; tone: string } {
  return DEADLINE_META[(state as DeadlineState) ?? 'none'] ?? DEADLINE_META.none
}

/** 本地时区的今天，YYYY-MM-DD（不要用 toISOString，跨时区会差一天） */
export function todayLocal(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00`)
  if (Number.isNaN(d.getTime())) return date
  d.setDate(d.getDate() + days)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 12-20 这种短格式；空日期不显示 */
export function fmtMd(date?: string | null): string {
  if (!date) return '—'
  const [, m, d] = date.slice(0, 10).split('-')
  return m && d ? `${m}-${d}` : date
}

/** 超期天数：今天已过交付截止日才 >0；没有截止日或已交付算 0 */
export function overdueDays(
  o: Pick<Order, 'deadlineState' | 'deliverDeadline' | 'status'>,
  today = todayLocal(),
): number {
  if (o.deadlineState !== 'overdue' || !o.deliverDeadline) return 0
  if (o.status === 'delivered' || o.status === 'cancelled') return 0
  const end = new Date(`${o.deliverDeadline.slice(0, 10)}T00:00:00`).getTime()
  const now = new Date(`${today}T00:00:00`).getTime()
  return Math.max(0, Math.round((now - end) / 86_400_000))
}

/** 一条交期的自然语言：`选图 12-15 · 交付 12-20` */
export function deadlineLine(o: Pick<Order, 'selectDeadline' | 'deliverDeadline'>): string {
  return `选图 ${fmtMd(o.selectDeadline)} · 交付 ${fmtMd(o.deliverDeadline)}`
}
