/**
 * 工作台首页（0.5.2）：粒子店名 + 六张信息卡。
 *
 * 数据全部来自已有接口，没有新增后端：
 *   - api.adminOrders()                 → 今日计划 / 待处理 / 订单状态分布 / 客户
 *   - api.adminStats(月首, 今天)         → 经营（本月）的营收、回款率、客单价
 *   - api.adminStats(13 天前, 今天)      → 14 天迷你柱状趋势的 byDay
 *   - api.equipmentUsage()              → 设备在用 / 维修中 / 长期闲置（按"从未出场且入库超 90 天"估）
 *
 * 拿不到数据一律显示「暂无」，不拿 0 冒充实数（例如待回访：后端没有评价接口，
 * 就老实写"暂无"，不按"交付超 7 天"硬凑一个数）。
 *
 * 布局：12 列 grid，第一行 5+3+4，第二行 4+4+4；窄于 1280 退成 6 列再到单列。
 * 卡片统一用 .card，0.5.1 的 `data-minimal="on"` 规则会自动去底色留分隔线。
 */
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  api,
  type AdminEquipment,
  type EquipmentUsagePayload,
  type Order,
  type OrderStatus,
  type Stats,
} from '../api'
import { useAuth } from '../auth'
import { usePrefs } from '../lib/prefs'
import { Badge, STATUS_META, STATUS_ORDER, yuan } from '../ui'
import ParticleTitle from '../components/ParticleTitle'
import '../styles-dashboard.css'

const PHOTOGRAPHER: Record<string, string> = { qinglin: '青麟', xiaqi: '夏七' }

/** 今日计划最多显示几条，超出折成"还有 N 场" */
const PLAN_LIMIT = 5

/** 在途状态：7 个（已交付/已取消不算在途） */
const ACTIVE_STATUS: OrderStatus[] = STATUS_ORDER.filter((s) => s !== 'delivered' && s !== 'cancelled')

const WEEK = ['日', '一', '二', '三', '四', '五', '六']

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function dateStr(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** '15:00:00' / '15:00' → '15:00'；空值给 '--:--' */
function hhmm(t: string | null | undefined): string {
  return t ? t.slice(0, 5) : '--:--'
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : '加载失败'
}

/** 客户口径：本月新客 = 该手机号首单在本月；复购 = 手机号出现 ≥2 次（都排除已取消） */
function customerFigures(list: Order[], monthStart: string): { newCount: number; repeat: number } {
  const byPhone = new Map<string, { count: number; first: string }>()
  for (const o of list) {
    if (o.status === 'cancelled') continue
    const phone = (o.contactPhone ?? '').trim()
    if (!phone) continue
    const created = (o.createdAt ?? '').slice(0, 10)
    const cur = byPhone.get(phone)
    if (!cur) {
      byPhone.set(phone, { count: 1, first: created })
    } else {
      cur.count += 1
      if (created && (!cur.first || created < cur.first)) cur.first = created
    }
  }
  let newCount = 0
  let repeat = 0
  for (const v of byPhone.values()) {
    if (v.first && v.first >= monthStart) newCount += 1
    if (v.count >= 2) repeat += 1
  }
  return { newCount, repeat }
}

function CardHead({ title, to, note }: { title: string; to: string; note?: string }) {
  return (
    <header className="dash-card-head">
      <h2 className="dash-card-title">
        {title}
        {note ? <small className="dash-card-note">{note}</small> : null}
      </h2>
      <Link className="dash-more" to={to}>
        查看 →
      </Link>
    </header>
  )
}

function TodoRow({ to, label, n }: { to: string; label: string; n: number }) {
  return (
    <Link className={`dash-todo-row${n ? '' : ' is-zero'}`} to={to}>
      <span className="dash-todo-n">{n}</span>
      <span className="dash-todo-l">{label}</span>
      <span className="dash-todo-arrow" aria-hidden="true">
        →
      </span>
    </Link>
  )
}

export default function Dashboard() {
  const { prefs } = usePrefs()
  const { user } = useAuth()
  const [now] = useState(() => new Date())
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [statsMonth, setStatsMonth] = useState<Stats | null>(null)
  const [stats14, setStats14] = useState<Stats | null>(null)
  const [equip, setEquip] = useState<EquipmentUsagePayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const today = dateStr(now)
  const monthStart = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-01`
  const day14 = useMemo(() => {
    const d = new Date(now)
    d.setDate(d.getDate() - 13)
    return dateStr(d)
  }, [now])
  const dayKeys14 = useMemo(
    () =>
      Array.from({ length: 14 }, (_, i) => {
        const d = new Date(now)
        d.setDate(d.getDate() - 13 + i)
        return dateStr(d)
      }),
    [now],
  )

  useEffect(() => {
    let alive = true
    const problems: string[] = []
    setLoading(true)
    setError('')
    const fail = (what: string, e: unknown) => {
      problems.push(`${what}：${errText(e)}`)
    }
    void Promise.all([
      api
        .adminOrders()
        .then((v) => {
          if (alive) setOrders(v)
        })
        .catch((e: unknown) => fail('订单', e)),
      api
        .adminStats(monthStart, today)
        .then((v) => {
          if (alive) setStatsMonth(v)
        })
        .catch((e: unknown) => fail('本月经营', e)),
      api
        .adminStats(day14, today)
        .then((v) => {
          if (alive) setStats14(v)
        })
        .catch((e: unknown) => fail('14 天趋势', e)),
      api
        .equipmentUsage()
        .then((v) => {
          if (alive) setEquip(v)
        })
        .catch((e: unknown) => fail('设备', e)),
    ]).then(() => {
      if (!alive) return
      setLoading(false)
      setError(problems.length ? `部分数据没取到，对应卡片显示「暂无」：${problems.join('；')}` : '')
    })
    return () => {
      alive = false
    }
  }, [monthStart, today, day14])

  const todayList = useMemo(
    () =>
      (orders ?? [])
        .filter((o) => o.scheduledDate === today && o.status !== 'cancelled')
        .sort((a, b) => (a.slotStart ?? '').localeCompare(b.slotStart ?? '')),
    [orders, today],
  )

  const nextShoot = useMemo(() => {
    const later = (orders ?? [])
      .filter((o) => o.status !== 'cancelled' && o.scheduledDate > today)
      .sort(
        (a, b) =>
          a.scheduledDate.localeCompare(b.scheduledDate) ||
          (a.slotStart ?? '').localeCompare(b.slotStart ?? ''),
      )
    return later[0] ?? null
  }, [orders, today])

  const pending = useMemo(() => {
    const count = (s: OrderStatus) => (orders ?? []).filter((o) => o.status === s).length
    const deposit = count('pending_deposit')
    const retouch = count('retouch_review')
    const balance = count('pending_balance')
    return { deposit, retouch, balance, total: deposit + retouch + balance }
  }, [orders])

  // 超期单（dealineState 是后端算好的派生值，这里只数数）
  const overdueCount = useMemo(
    () => (orders ?? []).filter((o) => o.deadlineState === 'overdue').length,
    [orders],
  )

  const statusCount = useMemo(() => {
    const map = new Map<OrderStatus, number>()
    for (const o of orders ?? []) map.set(o.status, (map.get(o.status) ?? 0) + 1)
    return map
  }, [orders])
  const activeTotal = ACTIVE_STATUS.reduce((sum, s) => sum + (statusCount.get(s) ?? 0), 0)

  const biz = statsMonth?.totals
  const trend = useMemo(
    () =>
      dayKeys14.map((date) => ({
        date,
        n: stats14?.byDay.find((d) => d.date === date)?.orders ?? 0,
      })),
    [dayKeys14, stats14],
  )
  const maxTrend = Math.max(1, ...trend.map((t) => t.n))

  const equipFigures = useMemo(() => {
    const list: AdminEquipment[] = equip?.equipment ?? []
    const used = new Set((equip?.usage ?? []).map((u) => u.equipmentId))
    const nowMs = now.getTime()
    let inUse = 0
    let repairing = 0
    let idle = 0
    let sold = 0
    for (const e of list) {
      if (e.status === 'sold') {
        sold += 1
        continue
      }
      if (e.status === 'repairing') {
        repairing += 1
        continue
      }
      inUse += 1
      if (used.has(e.id)) continue
      const bought = e.purchasedAt ? Date.parse(`${e.purchasedAt}T00:00:00`) : NaN
      if (Number.isFinite(bought) && nowMs - bought > 90 * 86_400_000) idle += 1
    }
    return { inUse, repairing, idle, sold, total: list.length }
  }, [equip, now])

  const customers = useMemo(() => customerFigures(orders ?? [], monthStart), [orders, monthStart])

  const hour = now.getHours()
  const greeting = hour < 6 ? '凌晨好' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好'
  const name = user?.nickname ?? user?.phone ?? '你好'
  const dateLabel = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 星期${WEEK[now.getDay()]}`
  const firstRun = prefs.onboarded !== true

  return (
    <div className="dash-wrap">
      {firstRun ? (
        <div className="card dash-firstrun">
          <div>
            <b>第一次使用，先花一分钟把你的习惯定下来</b>
            <p className="dash-fine">订单列表用表格还是卡片、设备收益怎么算、要不要开定价助手——之后随时能在「偏好设置」里改。</p>
          </div>
          <Link to="/prefs" className="btn btn-primary">
            去设置
          </Link>
        </div>
      ) : null}

      <section className="dash-hero">
        {/* 文字/配色/数量从 prefs.particle 读（设置页可改），这里不再写死 */}
        <ParticleTitle />
        <p className="dash-hero-sub">
          <span>{dateLabel}</span>
          <span className="dash-sep" aria-hidden="true">
            ·
          </span>
          <span>
            {greeting}，{name}
          </span>
          <span className="dash-sep" aria-hidden="true">
            ·
          </span>
          <span>
            今天 <b>{todayList.length}</b> 场拍摄 · <b>{pending.total}</b> 件待处理
          </span>
        </p>
      </section>

      {error ? (
        <p className="dash-alert" role="status">
          {error}
        </p>
      ) : null}

      <div className="dash-grid">
        {/* 1. 今日计划 —— 12 列里占 5 列 */}
        <section className="card dash-card dash-plan">
          <CardHead title="今日计划" to="/schedule" />
          {todayList.length === 0 ? (
            <div className="dash-empty">
              <span className="dash-empty-text">
                {loading && !orders ? '加载中…' : '今天没有拍摄'}
              </span>
              {nextShoot ? (
                <span className="dash-next">
                  下一场：{nextShoot.scheduledDate.slice(5)} {hhmm(nextShoot.slotStart)} ·{' '}
                  {nextShoot.contactName} · {nextShoot.packageName}
                </span>
              ) : (
                <span className="dash-empty-text">后面的档期也还空着</span>
              )}
            </div>
          ) : (
            <ul className="dash-timeline">
              {todayList.slice(0, PLAN_LIMIT).map((o) => (
                <li key={o.id}>
                  <Link className="dash-plan-row" to={`/orders/${o.id}`}>
                    <span className="dash-time">{hhmm(o.slotStart)}</span>
                    <span className="dash-plan-main">
                      <b>{o.contactName}</b>
                      <small>
                        {o.packageName} · {PHOTOGRAPHER[o.photographer] ?? o.photographer}
                      </small>
                    </span>
                    <Badge tone={STATUS_META[o.status].tone}>{STATUS_META[o.status].label}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {todayList.length > PLAN_LIMIT ? (
            <Link className="dash-foot-link" to="/schedule">
              还有 {todayList.length - PLAN_LIMIT} 场 →
            </Link>
          ) : null}
        </section>

        {/* 2. 待处理 —— 3 列：三项数字点进去就是筛好的订单列表 */}
        <section className="card dash-card dash-todo">
          <CardHead title="待处理" to="/orders" />
          {overdueCount > 0 ? (
            <Link className="dash-overdue" to="/orders">
              <b>超期 {overdueCount} 单</b>
              <span>已过交付截止，点这里处理 →</span>
            </Link>
          ) : null}
          <div className="dash-todo-list">
            <TodoRow to="/orders?status=pending_deposit" label="待收定金" n={pending.deposit} />
            <TodoRow to="/orders?status=retouch_review" label="试修待确认" n={pending.retouch} />
            <TodoRow to="/orders?status=pending_balance" label="待收尾款" n={pending.balance} />
          </div>
          <p className="dash-fine">点一行跳到已筛选的订单列表</p>
        </section>

        {/* 3. 经营（本月） —— 4 列：三个数 + 14 天迷你柱状 */}
        <section className="card dash-card dash-biz">
          <CardHead title="经营（本月）" to="/analytics" />
          {biz ? (
            <>
              <div className="dash-kpis">
                <div className="dash-kpi">
                  <span>营收</span>
                  <b>{yuan(biz.bookedAmount)}</b>
                </div>
                <div className="dash-kpi">
                  <span>回款率</span>
                  <b>{biz.collectionRate.toFixed(0)}%</b>
                </div>
                <div className="dash-kpi">
                  <span>客单价</span>
                  <b>{yuan(biz.avgTicket)}</b>
                </div>
              </div>
              {stats14 ? (
                <>
                  <div className="dash-trend" role="img" aria-label={`近 14 天每日订单数，最高 ${maxTrend} 单`}>
                    {trend.map((t) => (
                      <i
                        key={t.date}
                        className={t.n === maxTrend && t.n > 0 ? 'is-peak' : ''}
                        style={{ height: `${Math.round((t.n / maxTrend) * 100)}%` }}
                        title={`${t.date.slice(5)}：${t.n} 单`}
                      />
                    ))}
                  </div>
                  <p className="dash-fine">近 14 天每日订单数 · 最高 {maxTrend} 单</p>
                </>
              ) : (
                <p className="dash-fine">14 天趋势暂无</p>
              )}
            </>
          ) : (
            <p className="dash-empty-text">{loading ? '加载中…' : '暂无'}</p>
          )}
        </section>

        {/* 4. 订单状态分布 —— 4 列：七个在途状态 */}
        <section className="card dash-card dash-status">
          <CardHead title="订单状态分布" to="/orders" note={`在途 ${activeTotal} 单`} />
          {orders ? (
            <div className="dash-status-list">
              {ACTIVE_STATUS.map((st) => {
                const n = statusCount.get(st) ?? 0
                const pct = activeTotal ? (n / activeTotal) * 100 : 0
                return (
                  <Link key={st} className="dash-status-row" to={`/orders?status=${st}`}>
                    <span className="dash-status-k">{STATUS_META[st].label}</span>
                    <span className="dash-status-track">
                      <i style={{ width: `${pct}%`, background: `var(--${STATUS_META[st].tone})` }} />
                    </span>
                    <span className="dash-status-v">{n}</span>
                  </Link>
                )
              })}
            </div>
          ) : (
            <p className="dash-empty-text">{loading ? '加载中…' : '暂无'}</p>
          )}
        </section>

        {/* 5. 设备状态 —— 4 列：三档，点击去设备页 */}
        <section className="card dash-card dash-equip">
          <CardHead title="设备状态" to="/devices" />
          {equip ? (
            <>
              <div className="dash-equip-list">
                <Link className="dash-equip-row" to="/devices">
                  <i className="dash-equip-dot" style={{ background: 'var(--ok)' }} />
                  <span className="dash-equip-l">在用</span>
                  <b className="dash-equip-n">{equipFigures.inUse}</b>
                </Link>
                <Link className="dash-equip-row" to="/devices">
                  <i className="dash-equip-dot" style={{ background: 'var(--warn)' }} />
                  <span className="dash-equip-l">维修中</span>
                  <b className="dash-equip-n">{equipFigures.repairing}</b>
                </Link>
                <Link className="dash-equip-row" to="/devices">
                  <i className="dash-equip-dot" style={{ background: 'var(--muted)' }} />
                  <span className="dash-equip-l">长期闲置（估）</span>
                  <b className="dash-equip-n">{equipFigures.idle}</b>
                </Link>
              </div>
              <p className="dash-fine">
                长期闲置 = 从未出场且入库超 90 天（估）
                {equipFigures.sold ? ` · 另有 ${equipFigures.sold} 件已出售` : ''}
              </p>
            </>
          ) : (
            <p className="dash-empty-text">{loading ? '加载中…' : '暂无'}</p>
          )}
        </section>

        {/* 6. 客户 —— 4 列 */}
        <section className="card dash-card dash-cust">
          <CardHead title="客户" to="/orders" />
          <div className="dash-cust-grid">
            <div className="dash-cust-cell">
              <b>{customers.newCount}</b>
              <span>本月新客</span>
            </div>
            <div className="dash-cust-cell">
              <b>{customers.repeat}</b>
              <span>复购（下单 ≥2 次）</span>
            </div>
            <div className="dash-cust-cell">
              <b className="is-dim">暂无</b>
              <span>待回访</span>
            </div>
          </div>
          <p className="dash-fine">复购按手机号去重；待回访要评价数据，后端还没有评价接口</p>
        </section>
      </div>

      {user?.role === 'photographer' ? (
        <p className="dash-fine">摄影师账号：订单/客户只统计你自己的单，全局数据在数据看板。</p>
      ) : null}
    </div>
  )
}
