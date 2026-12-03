import type { CSSProperties, ReactNode } from 'react'
import type { OrderStatus } from './api'

/**
 * 八态文案与配色：与后端 ORDER_STATUS_META、小程序 constants 保持一致（同一个人看同一个词）。
 * 2026-12-02 按交付流程重排：待修图拆成「待拷贝 / 拷贝完成」，中间插入「客户选图」。
 */
export const STATUS_META: Record<OrderStatus, { label: string; tone: string }> = {
  pending_deposit: { label: '待付定金', tone: 'warn' },
  waiting_shoot: { label: '待拍摄', tone: 'info' },
  copying: { label: '待拷贝', tone: 'info' },
  copied: { label: '拷贝完成', tone: 'ok' },
  selecting: { label: '客户选图', tone: 'info' },
  retouch_review: { label: '试修待确认', tone: 'info' },
  pending_balance: { label: '待付尾款', tone: 'warn' },
  delivered: { label: '已交付', tone: 'ok' },
  cancelled: { label: '已取消', tone: 'muted' },
}

export const STATUS_ORDER: OrderStatus[] = [
  'pending_deposit',
  'waiting_shoot',
  'copying',
  'copied',
  'selecting',
  'retouch_review',
  'pending_balance',
  'delivered',
  'cancelled',
]

export function yuan(cents: number): string {
  return `¥${(cents / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`
}

export function Badge({ tone = 'muted', children }: { tone?: string; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

/**
 * 卡片。className 用来挂 variant（.stat.sage 之类），style 留给一次性微调 ——
 * 两者共存是因为"这张卡属于哪一类"是设计语言，"多宽"是页面的事。
 */
export function Card({
  children,
  style,
  className,
}: {
  children: ReactNode
  style?: CSSProperties
  className?: string
}) {
  return (
    <section className={className ? `card ${className}` : 'card'} style={style}>
      {children}
    </section>
  )
}

export function Button({
  children,
  variant = 'default',
  disabled,
  loading,
  onClick,
  type = 'button',
}: {
  children: ReactNode
  variant?: 'primary' | 'default' | 'ghost' | 'danger'
  disabled?: boolean
  loading?: boolean
  onClick?: () => void
  type?: 'button' | 'submit'
}) {
  return (
    <button
      type={type}
      className={`btn btn-${variant}`}
      disabled={disabled || loading}
      onClick={onClick}
    >
      {loading ? '处理中…' : children}
    </button>
  )
}

export function Field({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
  hint,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  type?: string
  hint?: string
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <input
        className="input"
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  )
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      {hint ? <div className="empty-hint">{hint}</div> : null}
    </div>
  )
}
