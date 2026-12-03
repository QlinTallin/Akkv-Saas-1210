import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type Order } from '../api'
import { usePrefs } from '../lib/prefs'
import { useAuth } from '../auth'
import { Badge, Card, Empty, STATUS_META, STATUS_ORDER, yuan } from '../ui'

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function dateStr(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** 本周一 —— 排期按周一开头，和摄影师的说法一致（"下周一那场"） */
function mondayOf(d: Date): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const day = copy.getDay() || 7
  copy.setDate(copy.getDate() - (day - 1))
  return copy
}

function hourOf(time: string | null | undefined): number {
  if (!time) return 9
  return Number(time.slice(0, 2)) || 9
}

/**
 * 工作台 = 个人视角（今天要拍什么、什么等我处理），不是数据看板。
 * 店长也拍片，所以这里按"我"排；全局营业额去数据看板。
 */
export default function Dashboard() {
  const { prefs } = usePrefs()
  const { user } = useAuth()
  const [orders, setOrders] = useState<Order[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const now = new Date()
  const today = dateStr(now)

  useEffect(() => {
    let alive = true
    void api
      .adminOrders()
      .then((list) => {
        if (alive) setOrders(list)
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : '加载失败')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
 
  const firstRun = prefs.onboarded !== true

   return () => {
      alive = false
    }
  }, [])

  const mine = useMemo(() => {
    if (user?.role === 'photographer' && user.photographer) {
      return orders.filter((o) => o.photographer === user.photographer)
    }
    return orders
  }, [orders, user])

  const weekStart = dateStr(mondayOf(now))
  const weekEnd = (() => {
    const d = mondayOf(now)
    d.setDate(d.getDate() + 6)
    return dateStr(d)
  })()

  const todayList = mine
    .filter((o) => o.scheduledDate === today && o.status !== 'cancelled')
    .sort((a, b) => hourOf(a.slotStart) - hourOf(b.slotStart))

  const weekList = mine.filter(
    (o) => o.status !== 'cancelled' && o.scheduledDate >= weekStart && o.scheduledDate <= weekEnd,
  )

  const todo = mine.filter((o) =>
    ['pending_deposit', 'copying', 'retouch_review', 'pending_balance'].includes(o.status),
  )
  const todayIncome = todayList.reduce((sum, o) => sum + o.paidAmount, 0)

  const statusCount = useMemo(() => {
    const map = new Map<string, number>()
    for (const o of mine) map.set(o.status, (map.get(o.status) ?? 0) + 1)
    return map
  }, [mine])

  const hour = now.getHours()
  const greeting = hour < 6 ? '凌晨好' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好'
  const name = user?.nickname ?? user?.phone ?? '你好'

  const totalOrders = STATUS_ORDER.reduce((sum, st) => sum + (statusCount.get(st) ?? 0), 0)
  const firstRun = prefs.onboarded !== true

  return (
    <div className="page">
      <div className="stack">
      {firstRun ? (
        <div className="card" style={{ borderLeft: '3px solid var(--primary)' }}>
          <div className="row" style={{ justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <b>第一次使用，先花一分钟把你的习惯定下来</b>
              <p className="muted" style={{ fontSize: 12.5, margin: '4px 0 0' }}>
                订单列表用表格还是卡片、设备收益怎么算、要不要开定价助手——之后随时能在「偏好设置」里改。
              </p>
            </div>
            <Link to="/prefs" className="btn btn-primary">去设置</Link>
          </div>
        </div>
      ) : null}
      <section className="greeting">
        <div>
          <h1>
            {greeting}，{name}
          </h1>
          <p>
            今天 {todayList.length} 场拍摄，{todo.length} 件事等你处理。
            {user?.role === 'photographer' ? '这里只显示你自己的单，全局数据在数据看板。' : ''}
          </p>
        </div>
        <div className="greeting-actions">
          <Link className="btn btn-primary" to="/orders">
            去订单管理
          </Link>
          <Link className="btn" to="/schedule">
            看排期
          </Link>
        </div>
      </section>

      {error ? (
        <Card>
          <p className="error-text">{error}</p>
        </Card>
      ) : null}

      <div className="grid grid-4">
        <Card style={{ borderLeft: '3px solid var(--sage)' }}>
          <div className="stat-label">今天场次</div>
          <div className="stat-value">{todayList.length}</div>
          <div className="stat-hint">已排期且未取消</div>
        </Card>
        <Card style={{ borderLeft: '3px solid var(--lavender)' }}>
          <div className="stat-label">本周场次</div>
          <div className="stat-value">{weekList.length}</div>
          <div className="stat-hint">
            {weekStart.slice(5)} → {weekEnd.slice(5)}
          </div>
        </Card>
        <Card style={{ borderLeft: '3px solid var(--mist)' }}>
          <div className="stat-label">等我处理</div>
          <div className="stat-value">{todo.length}</div>
          <div className="stat-hint">待付定金 / 待确认 / 待付尾款</div>
        </Card>
        <Card style={{ borderLeft: '3px solid var(--primary)' }}>
          <div className="stat-label">今日实收</div>
          <div className="stat-value">{yuan(todayIncome)}</div>
          <div className="stat-hint">今天拍摄的订单已收金额</div>
        </Card>
      </div>

      <div className="split">
        <Card>
          <div className="card-title">
            今天的时间线
            <small className="muted" style={{ fontWeight: 400 }}>
              {today}
            </small>
          </div>
          {loading ? (
            <p className="muted">加载中…</p>
          ) : todayList.length === 0 ? (
            <Empty title="今天没有拍摄" hint="空档不耽误接单，客户在小程序上可以继续预约其它日期" />
          ) : (
            <div className="stack">
              {todayList.map((o) => (
                <div key={o.id} className="list-item">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>
                      {o.slotStart ?? '--'}–{o.slotEnd ?? '--'} · {o.packageName}
                    </div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {o.contactName} · {o.photographer === 'qinglin' ? '青麟' : o.photographer === 'xiaqi' ? '夏七' : o.photographer}
                      {o.locationDetail ? ` · ${o.locationDetail}` : ''}
                    </div>
                  </div>
                  <div className="row">
                    <Badge tone={STATUS_META[o.status].tone}>{STATUS_META[o.status].label}</Badge>
                    <Link className="btn btn-ghost" to={`/orders`}>
                      看详情
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <div className="card-title">等我处理</div>
          {todo.length === 0 ? (
            <Empty title="没有待办" hint="定金、试修确认、尾款都清完了" />
          ) : (
            <div className="stack">
              {todo.slice(0, 8).map((o) => (
                <Link key={o.id} to={`/orders/${o.id}`} className="list-item list-link">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>
                      {o.contactName} · {o.packageName}
                    </div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {o.orderNo} · {o.scheduledDate}
                    </div>
                  </div>
                  <Badge tone={STATUS_META[o.status].tone}>{STATUS_META[o.status].label}</Badge>
                </Link>
              ))}
              {todo.length > 8 ? (
                <Link className="btn" to="/orders">
                  还有 {todo.length - 8} 件
                </Link>
              ) : null}
            </div>
          )}
        </Card>
      </div>
      </div>

      <aside className="rail">
        <div className="rail-card">
          <div className="rail-title">
            订单状态分布 <i>共 {totalOrders} 单</i>
          </div>
          {STATUS_ORDER.map((st) => {
            const n = statusCount.get(st) ?? 0
            const pct = totalOrders ? Math.round((n / totalOrders) * 100) : 0
            return (
              <Link key={st} to={`/orders?status=${st}`} className="bar-line" style={{ textDecoration: 'none' }}>
                <span className="k">{STATUS_META[st].label}</span>
                <span className="b">
                  <i style={{ width: `${pct}%` }} />
                </span>
                <span className="v">{n}</span>
              </Link>
            )
          })}
        </div>

        <div className="rail-card">
          <div className="rail-title">修图与交付</div>
          <div className="rail-row">
            <Link to="/orders?status=retouch_review" className="n">
              试修待确认 <i className="rail-n">{statusCount.get('retouch_review') ?? 0}</i>
            </Link>
          </div>
          <div className="rail-row">
            <Link to="/orders?status=retouch_review" className="n">
              等客户确认试修 <i className="rail-n">{statusCount.get('retouch_review') ?? 0}</i>
            </Link>
          </div>
          <div className="rail-row">
            <Link to="/orders?status=pending_balance" className="n">
              待收尾款 / 待交付 <i className="rail-n">{statusCount.get('pending_balance') ?? 0}</i>
            </Link>
          </div>
        </div>

        <div className="rail-card">
          <div className="rail-title">常用入口</div>
          <div className="rail-row">
            <Link to="/photos" className="n">
              上传客片到小程序
            </Link>
          </div>
          <div className="rail-row">
            <Link to="/coupons" className="n">
              发一张优惠券
            </Link>
          </div>
          <div className="rail-row">
            <Link to="/content" className="n">
              改首页文案
            </Link>
          </div>
          <div className="rail-row">
            <Link to="/settings" className="n">
              调整营业时间与定金
            </Link>
          </div>
        </div>
      </aside>
    </div>
  )
}
