/**
 * 交期（承诺 + 双向确认）—— 商家端展示层，和后端 `src/lib/deadline.ts` 保持同一套口径。
 *
 * 关键约定：`deadlineState` 是**后端算好的派生值**，前端只负责显示和给按钮，不写库、
 * 也不自己重新排优先级（否则两端对同一条单可能给出不同徽章）。这里只补两件后端没算的
 * 展示材料：
 *   1. 中文标签 + 角标颜色（DEADLINE_META）
 *   2. 「超期几天」—— 后端只给状态，天数按本地今天和前端的日期算，跨端差一天不算 bug
 */
import type { DeadlineState, Order } from '@/api/types'
import type { Tone } from '@/components/ui/Badge'
import { todayStr } from './format'

/** 五态 → 标签/颜色。none = 工作室还没确认（日期可能是下单自动算的） */
export const DEADLINE_META: Record<DeadlineState, { label: string; tone: Tone }> = {
  none: { label: '待确认交期', tone: 'muted' },
  promised: { label: '待客户确认', tone: 'warning' },
  accepted: { label: '客户已确认', tone: 'success' },
  overdue: { label: '已超期', tone: 'danger' },
  change_requested: { label: '客户申请改期', tone: 'warning' },
}

/** 未承诺/老数据 → 灰角标，绝不 undefined.tone */
export function deadlineMeta(state?: DeadlineState): { label: string; tone: Tone } {
  return (state ? DEADLINE_META[state] : undefined) ?? DEADLINE_META.none
}

/** '2026-12-15' → '12-15'；空值给破折号 */
export function fmtMd(date?: string | null): string {
  if (!date) return '—'
  const [, m, d] = date.slice(0, 10).split('-')
  return m && d ? `${m}-${d}` : date.slice(0, 10)
}

/** '2026-12-15T10:00:00.000Z' → '12-15 10:00' 之类的本地可读时刻 */
export function fmtWhen(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ')
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 纯日期差：today - deliverDeadline（天数），只在已超期时 > 0 */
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

/** 详情卡里的一行摘要：`选图 12-15 · 交付 12-20` */
export function deadlineLine(o: Pick<Order, 'selectDeadline' | 'deliverDeadline'>): string {
  return `选图 ${fmtMd(o.selectDeadline)} · 交付 ${fmtMd(o.deliverDeadline)}`
}

/** 简单校验：YYYY-MM-DD 且真实存在的日期（后端 isDate 同口径） */
export function isYmd(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const t = Date.parse(`${v}T00:00:00Z`)
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v
}
