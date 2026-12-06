/**
 * 交期（承诺 + 双向确认）—— 小程序端展示层。
 *
 * `deadlineState` 是后端算好的派生值（none | promised | accepted | overdue |
 * change_requested），这里只翻成客户看得懂的中文 + 角标颜色，不重排优先级。
 * 「超期几天」后端没返回，按本地今天和交付截止日算，跨端差一天不算 bug。
 */
import type { DeadlineState, Order } from '@/shared/types'

export type Tone = 'primary' | 'muted' | 'success' | 'warning' | 'danger' | 'info'

export const DEADLINE_META: Record<DeadlineState, { label: string; tone: Tone }> = {
  none: { label: '工作室未确认', tone: 'muted' },
  promised: { label: '待你确认', tone: 'warning' },
  accepted: { label: '已确认', tone: 'success' },
  overdue: { label: '已超期', tone: 'danger' },
  change_requested: { label: '已申请改期', tone: 'warning' },
}

/** 未知/老数据 → 灰角标，不崩页面 */
export function deadlineMeta(state?: DeadlineState): { label: string; tone: Tone } {
  return (state ? DEADLINE_META[state] : undefined) ?? DEADLINE_META.none
}

/** '2026-12-20' → '12-20'；空值破折号 */
export function fmtMd(date?: string | null): string {
  if (!date) return '—'
  const [, m, d] = date.slice(0, 10).split('-')
  return m && d ? `${m}-${d}` : date.slice(0, 10)
}

/** '2026-12-20T10:00:00.000Z' → '12-20 10:00' */
export function fmtWhen(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ')
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 本地今天 YYYY-MM-DD（不能用 toISOString：那是 UTC，晚上会差一天） */
export function todayStr(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 已超期时返回逾期天数，否则 0 */
export function overdueDays(
  o: Pick<Order, 'deadlineState' | 'deliverDeadline' | 'status'>,
  today: string = todayStr(),
): number {
  if (o.deadlineState !== 'overdue') return 0
  if (o.status === 'delivered' || o.status === 'cancelled') return 0
  if (!o.deliverDeadline) return 0
  const a = Date.parse(`${today.slice(0, 10)}T00:00:00Z`)
  const b = Date.parse(`${o.deliverDeadline.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(a) || Number.isNaN(b)) return 0
  return Math.max(0, Math.round((a - b) / 86_400_000))
}

/** 客户能确认/申请改期的前提：工作室先确认了交期，且订单还没交付/取消 */
export function canRespondDeadline(o: Pick<Order, 'promisedAt' | 'status'>): boolean {
  return Boolean(o.promisedAt) && o.status !== 'delivered' && o.status !== 'cancelled'
}
