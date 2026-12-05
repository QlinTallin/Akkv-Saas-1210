import { useEffect, useMemo, useState } from 'react'
import { api, ApiError, type Stats } from '../api'
import { Badge, Card, Button, Empty, yuan, STATUS_META } from '../ui'

/**
 * 数据看板
 *
 * 这里全部是订单表能算出来的真数据。访问量/漏斗这类需要埋点的指标先空着 ——
 * 空着比摆一个假的趋势图有用，至少在决定要不要投广告时不会看错数。
 */
export default function Analytics() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [range, setRange] = useState<'7' | '30' | '90'>('30')

  async function load(days: '7' | '30' | '90') {
    setBusy(true)
    setError('')
    try {
      const to = todayStr()
      const from = plusDays(to, -Number(days) + 1)
      setStats(await api.adminStats(from, to))
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void load(range)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range])

  const maxPaid = useMemo(() => Math.max(1, ...(stats?.byDay.map((d) => d.paid) ?? [0])), [stats])
  const maxOrders = useMemo(() => Math.max(1, ...(stats?.byDay.map((d) => d.orders) ?? [0])), [stats])

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">数据看板</h1>
          <p className="page-desc">
            统计口径：按<strong>拍摄日期</strong>归集，取消单不计入应收，客单价 = 应收 / 有效单量。
          </p>
        </div>
        <div className="toolbar">
          {(['7', '30', '90'] as const).map((d) => (
            <button key={d} className={`chip ${range === d ? 'chip-active' : ''}`} onClick={() => setRange(d)}>
              近 {d} 天
            </button>
          ))}
          <Button onClick={() => void load(range)} loading={busy}>
            刷新
          </Button>
        </div>
      </div>

      {error ? <p className="error-text">{error}</p> : null}

      {!stats ? (
        <Card>
          <p className="muted">加载中…</p>
        </Card>
      ) : (
        <>
          <div className="grid grid-3">
            <Card className="stat sage">
              <div className="stat-label">应收（{stats.range.days} 天）</div>
              <div className="stat-value">{yuan(stats.totals.bookedAmount)}</div>
              <div className="stat-hint">
                已收 {yuan(stats.totals.paidAmount)} · 回款率 {stats.totals.collectionRate}%
              </div>
            </Card>
            <Card className="stat lavender">
              <div className="stat-label">有效单量</div>
              <div className="stat-value">{stats.totals.validOrders}</div>
              <div className="stat-hint">
                取消 {stats.totals.cancelled} · 已交付 {stats.totals.delivered}
              </div>
            </Card>
            <Card className="stat mist">
              <div className="stat-label">客单价</div>
              <div className="stat-value">{yuan(stats.totals.avgTicket)}</div>
              <div className="stat-hint">定金合计 {yuan(stats.totals.depositAmount)}</div>
            </Card>
          </div>

          <Card>
            <h2 className="card-title">每日单量与实收</h2>
            {stats.byDay.length === 0 ? (
              <Empty title="这段时间没有订单" hint="换个时间范围，或去小程序下一单试试" />
            ) : (
              <>
                <div className="bars">
                  {stats.byDay.map((d) => (
                    <div key={d.date} className="bar-col" title={`${d.date}｜${d.orders} 单｜${yuan(d.paid)}`}>
                      <div className="bar bar-orders" style={{ height: `${(d.orders / maxOrders) * 100}%` }} />
                      <div className="bar bar-paid" style={{ height: `${(d.paid / maxPaid) * 100}%` }} />
                    </div>
                  ))}
                </div>
                <div className="legend">
                  <span>
                    <i className="dot dot-orders" /> 单量（最高 {maxOrders}）
                  </span>
                  <span>
                    <i className="dot dot-paid" /> 实收（最高 {yuan(maxPaid)}）
                  </span>
                  <span className="muted">
                    {stats.byDay[0]?.date} → {stats.byDay[stats.byDay.length - 1]?.date}
                  </span>
                </div>
              </>
            )}
          </Card>

          <div className="grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <Card>
              <h2 className="card-title">按摄影师</h2>
              {stats.byPhotographer.length === 0 ? (
                <p className="muted">暂无数据</p>
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>摄影师</th>
                      <th>单量</th>
                      <th>实收</th>
                </tr>
                  </thead>
                  <tbody>
                    {stats.byPhotographer.map((r) => (
                      <tr key={r.photographer}>
                        <td>{r.photographer === 'qinglin' ? '青麟' : r.photographer === 'xiaqi' ? '夏七' : r.photographer}</td>
                        <td className="num">{r.orders}</td>
                        <td className="num">{yuan(r.paid)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>

            <Card>
              <h2 className="card-title">按套系</h2>
              {stats.byPackage.length === 0 ? (
                <p className="muted">暂无数据</p>
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>套系</th>
                      <th>单量</th>
                      <th>实收</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.byPackage.map((r) => (
                      <tr key={r.name}>
                        <td>{r.name}</td>
                        <td className="num">{r.orders}</td>
                        <td className="num">{yuan(r.paid)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>

          <Card>
            <h2 className="card-title">订单状态分布</h2>
            <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
              {stats.byStatus.map((r) => (
                <span key={r.status} className="chip-kv">
                  <Badge tone={STATUS_META[r.status]?.tone ?? 'muted'}>{STATUS_META[r.status]?.label ?? r.status}</Badge>
                  <strong>{r.count}</strong>
                </span>
              ))}
            </div>
          </Card>

          <Card>
            <h2 className="card-title">这些数字从哪来</h2>
            <p className="muted">
              全部来自订单表，不需要额外接口，也不需要埋点：应收取「应收金额」、实收取「已收金额」、单量排除已取消。
              访问量、转化漏斗、渠道来源那类指标要小程序侧记录“谁在什么时候打开了哪一页”，属于另一件事，等真要做的时候再加。
            </p>
          </Card>
        </>
      )}
    </>
  )
}

function messageOf(e: unknown): string {
  if (e instanceof ApiError) return `${e.message}${e.code ? `（${e.code}）` : ''}`
  return e instanceof Error ? e.message : String(e)
}

function todayStr(): string {
  const d = new Date(Date.now() + 8 * 3600_000)
  return d.toISOString().slice(0, 10)
}

function plusDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00+08:00`)
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}
