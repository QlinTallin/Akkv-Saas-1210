import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api, type AdminAction, type Order, type OrderStatus } from '../api'
import FreeBoard, { useFreeBoard } from '../components/FreeBoard'
import { Card, Empty, STATUS_META, STATUS_ORDER, yuan } from '../ui'
import { useViewMode } from '../lib/prefs'
import { useVisiblePoll } from '../lib/useVisiblePoll'
import { overdueDays } from '../deadline'

/** 商家动作与状态前置条件（与后端 assertTransition 一致；按钮不合法就不出现） */
const ACTIONS: { action: AdminAction; label: string; from: OrderStatus[]; kind?: 'primary' | 'danger' }[] = [
  { action: 'confirm_offline_payment', label: '收线下定金', from: ['pending_deposit'], kind: 'primary' },
  // mark_shot 已移除：拍摄完成只能由现场拍摄的人在手机端确认（后端同步加了 403 MOBILE_ONLY 闸门）
  { action: 'send_delivery', label: '交付成片', from: ['retouch_review', 'pending_balance'], kind: 'primary' },
  {
    action: 'cancel',
    label: '取消',
    from: ['pending_deposit', 'waiting_shoot', 'copying', 'copied', 'selecting', 'retouch_review', 'pending_balance'],
    kind: 'danger',
  },
]

/** 进度只表示"走到第几步"，不表示完成度百分比 —— 八态是人定的，别让它看起来像 KPI */
const STEP: Record<OrderStatus, number> = {
  pending_deposit: 0,
  waiting_shoot: 1,
  copying: 2,
  copied: 3,
  selecting: 4,
  retouch_review: 5,
  pending_balance: 6,
  delivered: 7,
  cancelled: 0,
}

/**
 * 状态二级筛选（2026-12-03）：第一层只有 4 个粗筛，七八个进行中细状态收进下拉。
 * 九个 chip 挤一排既看不清也点不准；粗筛回答"这一批还剩多少"，
 * 再点下拉定位到"待拍摄 / 待拷贝"这种具体环节。
 */
type Coarse = 'all' | 'live' | 'done' | 'cancelled'

const COARSE: { key: Coarse; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'live', label: '进行中' },
  { key: 'done', label: '已完成' },
  { key: 'cancelled', label: '已取消' },
]

/** 下拉里只放"进行中"的细状态：已交付/已取消已经有自己的粗筛，重复放会让人以为漏了 */
const FINE_STATUS: OrderStatus[] = STATUS_ORDER.filter((s) => s !== 'delivered' && s !== 'cancelled')

/** 任一状态属于哪个粗筛：已交付算"已完成"，已取消算"已取消"，其余都算"进行中" */
function coarseOf(s: Coarse | OrderStatus): Coarse {
  if (s === 'all' || s === 'live' || s === 'done' || s === 'cancelled') return s
  if (s === 'delivered') return 'done'
  return 'live'
}

function inGroup(o: Order, k: Coarse | OrderStatus): boolean {
  if (k === 'all') return true
  if (k === 'live') return o.status !== 'delivered' && o.status !== 'cancelled'
  if (k === 'done') return o.status === 'delivered'
  return o.status === k
}

/**
 * 工作台卡片用 /orders?status=xxx 带着筛选跳进来（0.5.2）。
 * 只认已知的粗筛或九态；认不出的参数当没传，避免手改 URL 把列表搞成空白。
 */
function normalizeStatus(raw: string | null): Coarse | OrderStatus | null {
  if (!raw) return null
  if (COARSE.some((c) => c.key === raw)) return raw as Coarse
  if ((STATUS_ORDER as string[]).includes(raw)) return raw as OrderStatus
  return null
}

const PHOTOGRAPHER: Record<string, string> = { qinglin: '青麟', xiaqi: '夏七' }

function todayStr() {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export default function Orders() {
  const [orders, setOrders] = useState<Order[]>([])
  const [params] = useSearchParams()
  const [status, setStatus] = useState<Coarse | OrderStatus>(() => normalizeStatus(params.get('status')) ?? 'all')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [openId, setOpenId] = useState('')
  const [view, setView] = useViewMode('orders', 'table')
  const nav = useNavigate()

  // 已经停在订单列表时，再从工作台点另一张卡跳过来（query 变了、组件没重建）也能切筛选。
  // 直接改下拉/粗筛不写回 URL，所以这里不会和下面的 setStatus 互相打断。
  useEffect(() => {
    const next = normalizeStatus(params.get('status'))
    if (next) setStatus((cur) => (cur === next ? cur : next))
  }, [params])

  /**
   * 一行的两种动作：单击展开详情，双击进订单页（修图/交付）。
   * 为什么要用定时器：双击会先触发两次 click。如果不延迟，
   * 双击时详情会先展开再收起，看着像"点了没反应"。
   * 220ms 是经验值：比双击间隔上限（约 300ms）短，人感觉不到延迟。
   */
  const clickTimer = useRef<number | null>(null)
  const onClickRow = (id: string): void => {
    if (clickTimer.current) window.clearTimeout(clickTimer.current)
    clickTimer.current = window.setTimeout(() => {
      clickTimer.current = null
      setOpenId((prev) => (prev === id ? '' : id))
    }, 220)
  }
  const onDoubleRow = (id: string): void => {
    if (clickTimer.current) {
      window.clearTimeout(clickTimer.current)
      clickTimer.current = null
    }
    nav(`/orders/${id}`)
  }

  /** quiet=true 用于自动轮询：不闪 loading、不动滚动位置，失败也不弹错误条 */
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    try {
      const next = await api.adminOrders()
      // 数据没变就不 setState：30s 轮询不能把列表/滚动位置各重排一次
      setOrders((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
      if (!quiet) setError('')
    } catch (e) {
      if (!quiet) setError(e instanceof Error ? e.message : '加载失败')
    } finally {
      if (!quiet) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // 订单列表自动刷新：30s 一次，切回前台/窗口聚焦立即拉；切到后台停。
  // 真机问题（2026-12-06）：两个窗口并排时 A 改状态，B 的列表必须自己变。
  useVisiblePoll(() => load(true), 30_000)

  const today = todayStr()
  const list = useMemo(() => orders.filter((o) => inGroup(o, status)), [orders, status])
  const countFor = (k: Coarse | OrderStatus): number => orders.filter((o) => inGroup(o, k)).length
  const fine = FINE_STATUS.includes(status as OrderStatus)
  const live = useMemo(() => orders.filter((o) => o.status !== 'cancelled'), [orders])
  const todays = useMemo(() => live.filter((o) => o.scheduledDate === today).sort((a, b) => a.slotStart.localeCompare(b.slotStart)), [live, today])
  const waiting = useMemo(
    () => orders.filter((o) => o.status === 'pending_deposit' || o.status === 'retouch_review' || o.status === 'pending_balance'),
    [orders],
  )
  const lowBalance = useMemo(() => orders.filter((o) => o.status === 'pending_balance'), [orders])

  const monthRevenue = live.reduce((s, o) => s + o.paidAmount, 0)
  const monthBooked = live.reduce((s, o) => s + o.totalAmount, 0)

  const run = async (order: Order, action: AdminAction) => {
    if (action === 'cancel' && !window.confirm(`确定取消 ${order.orderNo}？这个动作会写进操作日志。`)) return
    let payload: Record<string, unknown> = {}
    if (action === 'send_delivery') {
      const url = window.prompt('贴入网盘分享链接（客户在小程序里会看到"复制链接"）')
      if (!url) return
      payload = { downloadUrl: url }
    }
    setBusyId(order.id)
    setError('')
    try {
      const updated = await api.orderAction(order.id, action, payload)
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)))
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusyId('')
    }
  }

  const board = useFreeBoard('orders', [
    { id: 'stats', x: 0, y: 0, w: 12, h: 3 },
    { id: 'table', x: 0, y: 3, w: 8, h: 12 },
    { id: 'rail', x: 8, y: 3, w: 4, h: 12 },
  ])
  const CARD_NAME: Record<string, string> = { stats: '本月概览', table: '订单列表', rail: '侧栏' }
  const cards: Record<string, ReactNode> = {
    stats: <div className="grid grid-4" style={{ height: '100%' }}>
        <Card className="stat sage">
          <div className="stat-label">本月实收</div>
          <div className="stat-value">{yuan(monthRevenue)}</div>
          <div className="stat-foot">{live.length} 单 · 应收 {yuan(monthBooked)}</div>
        </Card>
        <Card className="stat lavender">
          <div className="stat-label">今天要拍</div>
          <div className="stat-value">{todays.length}</div>
          <div className="stat-foot">{todays.length ? `${todays[0].slotStart} 开始第一场` : '今天没有排期'}</div>
        </Card>
        <Card className="stat mist">
          <div className="stat-label">等你处理</div>
          <div className="stat-value">{waiting.length}</div>
          <div className="stat-foot">待收定金 / 待确认 / 待收尾款</div>
        </Card>
        <Card className="stat rose">
          <div className="stat-label">待收尾款</div>
          <div className="stat-value">{yuan(lowBalance.reduce((s, o) => s + o.balanceAmount, 0))}</div>
          <div className="stat-foot">{lowBalance.length} 单</div>
        </Card></div>,
    table: <div className="card" style={{ height: '100%', overflow: 'auto' }}>
            <div className="card-head" style={{ padding: '10px 12px 0' }}>
              <div className="muted" style={{ fontSize: 12 }}>
                展示方式
              </div>
              <div className="chips">
                <span className="muted" style={{ fontSize: 12, alignSelf: 'center', marginRight: 4 }}>
                  单击看详情 · 双击进入订单
                </span>
                <button className={`chip ${view === 'table' ? 'active' : ''}`} onClick={() => setView('table')}>
                  表格
                </button>
                <button className={`chip ${view === 'cards' ? 'active' : ''}`} onClick={() => setView('cards')}>
                  卡片
                </button>
                <button className={`chip ${view === 'timeline' ? 'active' : ''}`} onClick={() => setView('timeline')}>
                  日程
                </button>
              </div>
            </div>
            <div className="filters filters-status">
              <div className="chips">
                {COARSE.map((c) => (
                  <button
                    key={c.key}
                    className={`chip ${coarseOf(status) === c.key ? 'active' : ''}`}
                    onClick={() => setStatus(c.key)}
                  >
                    {c.label} {countFor(c.key)}
                  </button>
                ))}
              </div>
              <label className={`filter-select${fine ? ' on' : ''}`}>
                <select
                  className="input sm"
                  aria-label="按具体状态筛选"
                  value={fine ? status : ''}
                  onChange={(e) => setStatus(e.target.value ? (e.target.value as OrderStatus) : 'all')}
                >
                  <option value="">全部状态</option>
                  {FINE_STATUS.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_META[s].label}（{countFor(s)}）
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {list.length === 0 ? (
              <Empty title={loading ? '加载中…' : '这个状态下还没有订单'} />
            ) : view === 'cards' ? (
              <OrderCards list={list} onOpen={(id) => { setView('table'); setOpenId(id) }} />
            ) : view === 'timeline' ? (
              <OrderTimeline list={list} onOpen={(id) => { setView('table'); setOpenId(id) }} />
            ) : (
              <table className="table orders-table">
                <thead>
                  <tr>
                    <th>订单 / 客户</th>
                    <th>套系</th>
                    <th>金额</th>
                    <th>拍摄时间</th>
                    <th>状态</th>
                    <th>进度</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((o) => {
                    const next = ACTIONS.filter((a) => a.from.includes(o.status))
                    const expanded = openId === o.id
                    return (
                      <Fragment key={o.id}>
                        <tr
                          className={`row-click${expanded ? ' is-open' : ''}`}
                          onClick={() => onClickRow(o.id)}
                          onDoubleClick={() => onDoubleRow(o.id)}
                          title="单击看详情，双击进入订单"
                        >
                          <td>
                            <div className="tbl-user">
                              <span className="avatar">{o.contactName.slice(0, 1)}</span>
                              <div>
                                <b>{o.contactName}</b>
                                <small>
                                  <span className="tbl-no">{o.orderNo}</span> · {PHOTOGRAPHER[o.photographer] ?? o.photographer}
                                </small>
                              </div>
                            </div>
                          </td>
                          <td>{o.packageName}</td>
                          <td style={{ fontVariantNumeric: 'tabular-nums' }}>{yuan(o.totalAmount)}</td>
                          <td>
                            <div>{o.scheduledDate}</div>
                            <small className="muted">
                              {o.slotStart}–{o.slotEnd}
                            </small>
                          </td>
                          <td>
                            <span className={`pill-dot tone-${STATUS_META[o.status].tone}`}>{STATUS_META[o.status].label}</span>
                            {(() => {
                              const late = overdueDays(o)
                              return late > 0 ? <span className="deadline-late deadline-tag">超期 {late} 天</span> : null
                            })()}
                          </td>
                          <td>
                            <div className="prog">
                              <div className="b">
                                <i style={{ width: `${(STEP[o.status] / 5) * 100}%` }} />
                              </div>
                              <span>{STEP[o.status]}/5</span>
                            </div>
                          </td>
                        </tr>
                        {expanded ? (
                          <tr className="detail">
                            <td colSpan={6} style={{ background: 'var(--surface)' }}>
                              <div className="kv">
                                <div>
                                  <span>联系电话</span>
                                  <b>{o.contactPhone}</b>
                                </div>
                                <div>
                                  <span>地点</span>
                                  <b>{o.locationDetail || o.locationType}</b>
                                </div>
                                <div>
                                  <span>拍摄时长</span>
                                  <b>
                                    {o.durationMin ?? 120} 分钟
                                  </b>
                                </div>
                                <div>
                                  <span>应收 / 已付 / 待付</span>
                                  <b>
                                    {yuan(o.totalAmount)} / {yuan(o.paidAmount)} / {yuan(o.totalAmount - o.paidAmount)}
                                  </b>
                                </div>
                                {o.discountAmount > 0 ? (
                                  <div>
                                    <span>优惠</span>
                                    <b>-{yuan(o.discountAmount)}</b>
                                  </div>
                                ) : null}
                                {o.note ? (
                                  <div>
                                    <span>客户备注</span>
                                    <b>{o.note}</b>
                                  </div>
                                ) : null}
                                {o.downloadUrl ? (
                                  <div>
                                    <span>网盘链接</span>
                                    <b style={{ wordBreak: 'break-all' }}>{o.downloadUrl}</b>
                                  </div>
                                ) : null}
                              </div>
                              <div className="toolbar" style={{ marginTop: 8 }}>
                                {o.status === 'waiting_shoot' ||
                                o.status === 'copying' ||
                                o.status === 'copied' ||
                                o.status === 'selecting' ? (
                                  <Link className="btn sm primary" to={`/orders/${o.id}`}>
                                    去上传试修图 →
                                  </Link>
                                ) : null}
                                {next.map((a) => (
                                  <button
                                    key={a.action}
                                    className={`btn sm ${a.kind === 'primary' ? 'primary' : a.kind === 'danger' ? 'danger' : ''}`}
                                    disabled={busyId === o.id}
                                    onClick={() => void run(o, a.action)}
                                  >
                                    {a.label}
                                  </button>
                                ))}
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            )}
        </div>,
    rail: <div style={{ height: '100%' }}>
          <div className="rail-card">
            <div className="rail-title">
              今天要拍 <i>{today}</i>
            </div>
            {todays.length === 0 ? (
              <div className="muted" style={{ fontSize: 12, padding: '6px 0' }}>
                今天没有排期
              </div>
            ) : (
              todays.map((o) => (
                <div className="rail-row" key={o.id}>
                  <span className="t">{o.slotStart}</span>
                  <span className="n">
                    {o.contactName} · {o.packageName} · {PHOTOGRAPHER[o.photographer] ?? o.photographer}
                  </span>
                </div>
              ))
            )}
          </div>

          <div className="rail-card">
            <div className="rail-title">
              等你处理 <i>{waiting.length} 单</i>
            </div>
            {waiting.length === 0 ? (
              <div className="muted" style={{ fontSize: 12, padding: '6px 0' }}>
                没有待处理的单
              </div>
            ) : (
              waiting.slice(0, 6).map((o) => (
                <div className="rail-row" key={o.id}>
                  <span className={`pill-dot tone-${STATUS_META[o.status].tone}`}>{STATUS_META[o.status].label}</span>
                  <span className="n">
                    {o.contactName} · {o.packageName}
                  </span>
                  <span className="t">{yuan(o.totalAmount - o.paidAmount)}</span>
                </div>
              ))
            )}
          </div>

          <div className="rail-card">
            <div className="rail-title">状态分布</div>
            {STATUS_ORDER.filter((s) => s !== 'cancelled').map((s) => {
              const n = orders.filter((o) => o.status === s).length
              const pct = orders.length ? Math.round((n / orders.length) * 100) : 0
              return (
                <div className="bar-line" key={s}>
                  <span className="k">{STATUS_META[s].label}</span>
                  <span className="b">
                    <i style={{ width: `${pct}%` }} />
                  </span>
                  <span className="v">{n}</span>
                </div>
              )
            })}
          </div></div>,
  }

  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <h1 className="page-title">订单管理</h1>
          <p className="page-desc">维护订单状态与履约进度，处理改期与退款，跟进待收尾款与交付。</p>
        </div>
        <div className="toolbar">
          <button className="btn sm" onClick={() => board.setEditing(!board.editing)}>
            {board.editing ? '完成' : '编辑布局'}
          </button>
          <button className="btn sm" onClick={() => void load()} disabled={loading}>
            {loading ? '刷新中…' : '刷新'}
          </button>
        </div>
      </header>

      {error ? <div className="alert danger">{error}</div> : null}

      {board.editing ? (
        <div className="board-bar">
          <span>拖动卡片顶部灰带移动，右下角三角改大小（12 栅格 / 44px 行）。</span>
          <span className="row" style={{ gap: 6 }}>
            <button className="link-btn" onClick={() => board.reset()}>
              恢复默认
            </button>
            <button className="btn btn-primary" onClick={() => board.setEditing(false)}>
              完成
            </button>
          </span>
        </div>
      ) : null}

      <FreeBoard
        items={board.items}
        editing={board.editing}
        labels={CARD_NAME}
        render={(id) => cards[id] ?? null}
        onUpdate={board.update}
        onCommit={board.commit}
      />
    </div>
  )
}

/**
 * 卡片视图：给"按人记"的人用——一张单一张卡，扫一眼就知道今天谁、几点、多少钱。
 * 不做行内操作，点开回到表格展开详情（动作按钮只维护一份，避免两处逻辑漂移）。
 */
function OrderCards({ list, onOpen }: { list: Order[]; onOpen: (id: string) => void }) {
  return (
    <div className="grid grid-3" style={{ padding: 12 }}>
      {list.map((o) => (
        <div key={o.id} className="card" style={{ cursor: 'pointer' }} onClick={() => onOpen(o.id)}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <b style={{ fontSize: 13 }}>{o.contactName || o.packageName}</b>
            <span className="muted" style={{ fontSize: 11.5 }}>
              {o.orderNo.slice(-6)}
            </span>
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            {o.packageName} · {o.photographer === 'qinglin' ? '青麟' : '夏七'}
          </div>
          <div style={{ fontSize: 12.5, marginTop: 6 }}>
            {o.scheduledDate} {o.slotStart}-{o.slotEnd}
          </div>
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 8 }}>
            <span>
              <span className={`tag ${statusTagClass(o.status)}`}>{STATUS_META[o.status].label}</span>
              {(() => {
                const late = overdueDays(o)
                return late > 0 ? (
                  <span className="deadline-late deadline-tag" style={{ fontSize: 11 }}>
                    超期 {late} 天
                  </span>
                ) : null
              })()}
            </span>
            <b>{yuan(o.totalAmount)}</b>
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * 日程视图：按日期分组的竖排时间轴。
 * 用"日期 + 时间"排序而不是创建时间——摄影师脑子里记的是"哪天几点"。
 */
function OrderTimeline({ list, onOpen }: { list: Order[]; onOpen: (id: string) => void }) {
  const groups = useMemo(() => {
    const map = new Map<string, Order[]>()
    for (const o of list) {
      const arr = map.get(o.scheduledDate) ?? []
      arr.push(o)
      map.set(o.scheduledDate, arr)
    }
    return [...map.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, items]) => [date, items.sort((a, b) => a.slotStart.localeCompare(b.slotStart))] as const)
  }, [list])

  return (
    <div style={{ padding: 12 }}>
      {groups.map(([date, items]) => (
        <div key={date} style={{ marginBottom: 14 }}>
          <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
            {date} · {items.length} 场
          </div>
          {items.map((o) => (
            <div
              key={o.id}
              className="row"
              style={{
                gap: 10,
                padding: '8px 0',
                borderLeft: `3px solid ${o.serviceType === 'changzhao' ? 'var(--sage)' : 'var(--primary)'}`,
                paddingLeft: 10,
                cursor: 'pointer',
              }}
              onClick={() => onOpen(o.id)}
            >
              <b style={{ width: 78, fontSize: 12.5 }}>
                {o.slotStart}-{o.slotEnd}
              </b>
              <span style={{ flex: 1, minWidth: 0 }}>
                {o.contactName || '到店客户'} · {o.packageName}
              </span>
              <span className={`tag ${statusTagClass(o.status)}`}>{STATUS_META[o.status].label}</span>
              <b style={{ width: 74, textAlign: 'right' }}>{yuan(o.totalAmount)}</b>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function statusTagClass(status: OrderStatus): string {
  const tone = STATUS_META[status].tone
  return `tag-${tone === 'primary' ? 'primary' : tone === 'danger' ? 'danger' : tone === 'warn' ? 'warning' : tone === 'ok' ? 'success' : 'muted'}`
}
