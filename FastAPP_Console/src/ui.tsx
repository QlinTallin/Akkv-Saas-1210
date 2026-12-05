import { useEffect, useState } from 'react'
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

export function Badge({
  tone = 'muted',
  children,
  className,
}: {
  tone?: string
  children: ReactNode
  className?: string
}) {
  return (
    <span className={className ? `badge badge-${tone} ${className}` : `badge badge-${tone}`} data-ui="badge">
      {children}
    </span>
  )
}

/**
 * 卡片。className 用来挂 variant（.stat.sage 之类），style 留给一次性微调 ——
 * 两者共存是因为"这张卡属于哪一类"是设计语言，"多宽"是页面的事。
 *
 * 0.6.2：加 title/desc/actions/nested。只传 children 时 DOM 与旧版完全一致
 * （多一个 data-ui 属性），保证其它 12 个页面视觉零变化。
 */
export function Card({
  children,
  style,
  className,
  title,
  desc,
  actions,
  nested,
  collapsible = false,
  open,
  defaultOpen = true,
  onToggle,
  collapseKey,
}: {
  children: ReactNode
  style?: CSSProperties
  className?: string
  title?: ReactNode
  desc?: ReactNode
  actions?: ReactNode
  nested?: boolean
  /** 0.6.5：可折叠。收起时只留标题行，内容会在 200ms 动画结束后从 DOM 移除。 */
  collapsible?: boolean
  /** 受控展开状态（配合 onToggle 用；不传则在内部自管）。 */
  open?: boolean
  defaultOpen?: boolean
  onToggle?: () => void
  /** 写到 data-card-key，便于验收脚本与 localStorage 分键。 */
  collapseKey?: string
}) {
  const controlled = typeof open === 'boolean'
  const [innerOpen, setInnerOpen] = useState(defaultOpen)
  const isOpen = collapsible ? (controlled ? Boolean(open) : innerOpen) : true
  // mounted：内容是否在 DOM 里；expanded：是否处于展开动画终态。
  const [mounted, setMounted] = useState(isOpen)
  const [expanded, setExpanded] = useState(isOpen)
  useEffect(() => {
    if (!collapsible) return
    if (isOpen) {
      setMounted(true)
      const timer = window.setTimeout(() => setExpanded(true), 20)
      return () => window.clearTimeout(timer)
    }
    setExpanded(false)
    if (!mounted) return
    const timer = window.setTimeout(() => setMounted(false), 220)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, collapsible])

  const toggle = () => {
    if (!collapsible) return
    if (controlled) onToggle?.()
    else setInnerOpen((v) => !v)
  }
  const cls = ['card', nested ? 'ui-card-nested' : '', collapsible && !isOpen ? 'is-collapsed' : '', className ?? '']
    .filter(Boolean)
    .join(' ')
  return (
    <section
      className={cls}
      style={style}
      data-ui="card"
      data-card-key={collapseKey}
      data-open={collapsible ? (isOpen ? '1' : '0') : undefined}
    >
      {title || actions ? (
        <header
          className={collapsible ? 'ui-card-head ui-card-head--toggle' : 'ui-card-head'}
          onClick={collapsible ? toggle : undefined}
          onKeyDown={
            collapsible
              ? (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    toggle()
                  }
                }
              : undefined
          }
          role={collapsible ? 'button' : undefined}
          tabIndex={collapsible ? 0 : undefined}
          aria-expanded={collapsible ? isOpen : undefined}
          data-ui={collapsible ? 'card-toggle' : 'card-head'}
        >
          <div className="ui-card-heading">
            {title ? <h3 className="ui-card-title">{title}</h3> : null}
            {desc && (!collapsible || isOpen) ? <p className="ui-card-desc">{desc}</p> : null}
          </div>
          {actions ? (
            <div className="ui-card-actions" onClick={(e) => { if (collapsible) e.stopPropagation() }}>
              {actions}
            </div>
          ) : null}
          {collapsible ? (
            <span className="ui-card-caret" aria-hidden="true">
              {isOpen ? '▾' : '▸'}
            </span>
          ) : null}
        </header>
      ) : null}
      {collapsible ? (
        mounted ? (
          <div className={`ui-card-collapse${expanded ? ' is-open' : ''}`}>
            <div className="ui-card-body">{children}</div>
          </div>
        ) : null
      ) : (
        children
      )}
    </section>
  )
}

const BTN_SIZE: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'ui-btn--sm',
  md: 'ui-btn--md',
  lg: 'ui-btn--lg',
}

/**
 * 按钮。size 缺省时不输出尺寸 class —— 旧页面保持原来的 34px，只有设置页显式传
 * size="md" 才变成规范里的 32px。bare 给"卡片形态的可选项"用（不加 .btn 外观）。
 */
export function Button({
  children,
  variant = 'default',
  size,
  disabled,
  loading,
  onClick,
  type = 'button',
  title,
  ariaLabel,
  className,
  bare,
  dataUi = 'button',
}: {
  children: ReactNode
  variant?: 'primary' | 'default' | 'ghost' | 'danger'
  size?: 'sm' | 'md' | 'lg'
  disabled?: boolean
  loading?: boolean
  onClick?: () => void
  type?: 'button' | 'submit'
  title?: string
  ariaLabel?: string
  className?: string
  bare?: boolean
  dataUi?: string
}) {
  const cls = (bare
    ? [size ? BTN_SIZE[size] : '', className ?? '']
    : ['btn', `btn-${variant}`, size ? BTN_SIZE[size] : '', className ?? '']
  )
    .filter(Boolean)
    .join(' ')
  return (
    <button
      type={type}
      className={cls}
      disabled={disabled || loading}
      onClick={onClick}
      title={title}
      aria-label={ariaLabel}
      data-ui={dataUi}
    >
      {loading ? '处理中…' : children}
    </button>
  )
}

type LegacyFieldProps = {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  type?: string
  hint?: string
  children?: never
}

type BlockFieldProps = {
  label: string
  children?: ReactNode
  hint?: ReactNode
  error?: string
  layout?: 'stack' | 'inline'
  required?: boolean
  htmlFor?: string
  className?: string
  value?: never
  onChange?: never
  placeholder?: never
  type?: never
}

/**
 * 表单行。两种用法：
 *  - 旧用法 `{label, value, onChange}`：渲染原来的 label.input（其它页面在用，DOM 不变）；
 *  - 新用法传 children：渲染 `.ui-field`（label → control → hint/error），layout="inline"
 *    时是"左标签 / 右控件"的设置页行。
 */
export function Field(props: LegacyFieldProps | BlockFieldProps) {
  if ('value' in props) {
    const { label, value, onChange, placeholder, type = 'text', hint } = props as LegacyFieldProps
    return (
      <label className="field" data-ui="field">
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

  const { label, children, hint, error, layout = 'stack', required, htmlFor, className } =
    props as BlockFieldProps
  const cls = ['ui-field', `ui-field--${layout}`, className ?? ''].filter(Boolean).join(' ')
  return (
    <div className={cls} data-ui="field">
      <label className="ui-field-label" htmlFor={htmlFor}>
        {required ? <span className="ui-field-req" aria-hidden="true">*</span> : null}
        {label}
      </label>
      <div className="ui-field-main">
        {children ? <div className="ui-field-control">{children}</div> : null}
        {error ? (
          <p className="ui-field-error" role="alert">
            {error}
          </p>
        ) : hint ? (
          <p className="ui-field-hint">{hint}</p>
        ) : null}
      </div>
    </div>
  )
}

/** 复选框：15×15、inline-flex + gap 8、整行可点，颜色跟随 --primary。 */
export function Checkbox({
  checked,
  disabled,
  onChange,
  label,
  hint,
  ariaLabel,
  className,
}: {
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
  label: ReactNode
  hint?: ReactNode
  ariaLabel?: string
  className?: string
}) {
  const cls = ['ui-check', disabled ? 'is-disabled' : '', className ?? ''].filter(Boolean).join(' ')
  return (
    <span className="ui-check-wrap">
      <label className={cls} data-ui="checkbox">
      <input
        type="checkbox"
        className="ui-check-input"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        aria-label={ariaLabel ?? (typeof label === 'string' ? label : undefined)}
      />
        <span className="ui-check-body">
          <span className="ui-check-label">{label}</span>
          {hint ? <span className="ui-check-hint">{hint}</span> : null}
        </span>
      </label>
    </span>
  )
}

/** 分段选择器：高 32，值变化立刻回调（设置页走 prefs 防抖同步）。 */
export function Segmented<T extends string | number | null>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  ariaLabel?: string
}) {
  return (
    <div className="ui-seg" role="group" aria-label={ariaLabel} data-ui="segmented">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          className={o.value === value ? 'on' : ''}
          aria-pressed={o.value === value}
          data-ui="segmented-option"
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** 页面内分组标题 + 一行说明。 */
export function SectionTitle({
  title,
  desc,
  badge,
}: {
  title: string
  desc?: ReactNode
  badge?: ReactNode
}) {
  return (
    <div className="ui-section" data-ui="section-title">
      <div className="ui-section-head">
        <h2 className="ui-section-title">{title}</h2>
        {badge}
      </div>
      {desc ? <p className="ui-section-desc">{desc}</p> : null}
    </div>
  )
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="empty" data-ui="empty">
      <div className="empty-title">{title}</div>
      {hint ? <div className="empty-hint">{hint}</div> : null}
    </div>
  )
}
