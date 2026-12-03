import { useEffect, useState } from 'react'
import { api, type BackfillPlaceholder, type BackfillUser, type PhotoPackage } from '../api'
import { Badge, Button, Card, Empty } from '../ui'

const STATUS_OPTIONS = [
  { key: 'pending_deposit', label: '待付定金' },
  { key: 'waiting_shoot', label: '待拍摄' },
  { key: 'copying', label: '待拷贝' },
  { key: 'copied', label: '拷贝完成' },
  { key: 'selecting', label: '客户选图' },
  { key: 'retouch_review', label: '试修待确认' },
  { key: 'pending_balance', label: '待付尾款' },
  { key: 'delivered', label: '已交付' },
] as const

export default function Backfill() {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<BackfillUser[]>([])
  const [picked, setPicked] = useState<BackfillUser | null>(null)
  const [placeholders, setPlaceholders] = useState<BackfillPlaceholder[]>([])
  const [packages, setPackages] = useState<PhotoPackage[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const [form, setForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    slotStart: '10:00',
    photographer: 'qinglin' as 'qinglin' | 'xiaqi',
    packageId: '',
    contactName: '',
    contactPhone: '',
    guestCount: 1,
    locationDetail: '',
    note: '',
    status: 'delivered' as (typeof STATUS_OPTIONS)[number]['key'],
    paidYuan: '',
  })

  useEffect(() => {
    void api.site().then((s) => setPackages(s.packages)).catch(() => undefined)
    void api.backfillPlaceholders().then(setPlaceholders).catch(() => undefined)
  }, [])

  async function search() {
    if (q.trim().length < 2) {
      setMsg('至少输入 2 个字符（手机号后四位也行）')
      return
    }
    setBusy(true)
    try {
      setHits(await api.backfillSearch(q.trim()))
      setMsg('')
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '搜索失败')
    } finally {
      setBusy(false)
    }
  }

  function pick(u: BackfillUser) {
    setPicked(u)
    setForm((f) => ({ ...f, contactName: u.nickname, contactPhone: u.phone ?? '' }))
  }

  async function submit() {
    setBusy(true)
    try {
      const pkg = packages.find((p) => p.id === form.packageId)
      const order = await api.createManualOrder({
        photographer: form.photographer,
        date: form.date,
        slotStart: form.slotStart,
        packageId: form.packageId || undefined,
        serviceType: pkg?.serviceType ?? 'zhengpian',
        guestCount: form.guestCount,
        contactName: form.contactName || picked?.nickname || undefined,
        contactPhone: form.contactPhone || picked?.phone || undefined,
        locationDetail: form.locationDetail || undefined,
        note: form.note || '补录历史订单',
        userId: picked?.id,
        status: form.status,
        paidAmount: Math.round(Number(form.paidYuan || 0) * 100),
      })
      setMsg(`已补录 ${order.orderNo}，归属 ${picked ? picked.nickname : '新占位账号'}`)
      setPlaceholders(await api.backfillPlaceholders())
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '补录失败')
    } finally {
      setBusy(false)
    }
  }

  async function merge(p: BackfillPlaceholder) {
    const target = hits.find((h) => !h.placeholder && h.id !== p.id)
    if (!target) {
      setMsg('先在上面搜索出要并入的真实账号，再点合并')
      return
    }
    if (!window.confirm(`把「${p.nickname}」的 ${p.orderCount} 张单并到「${target.nickname}」？`)) return
    setBusy(true)
    try {
      const r = await api.backfillMerge(p.id, target.id)
      setMsg(`已并入 ${r.moved} 张订单`)
      setPlaceholders(await api.backfillPlaceholders())
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '合并失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <h1 className="page-title">订单补录</h1>
          <p className="page-desc">
            纸质单、微信里定的单，录进来就能占档、能核销。客户没账号也不会丢——先建占位账号，他哪天登录手机号就自动认领。
          </p>
        </div>
      </header>

      {msg ? <p className="ok-text">{msg}</p> : null}

      <Card>
        <div className="card-title">第一步：找到客户</div>
        <div className="row" style={{ gap: 8 }}>
          <input
            className="input"
            placeholder="手机号 / 账号 / 昵称，至少 2 位"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void search()
            }}
          />
          <Button variant="primary" onClick={() => void search()} disabled={busy}>
            搜索
          </Button>
        </div>
        {hits.length > 0 ? (
          <table className="table" style={{ marginTop: 10 }}>
            <thead>
              <tr>
                <th>客户</th>
                <th>手机号</th>
                <th>账号</th>
                <th>已有单</th>
                <th>累计已付</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {hits.map((h) => (
                <tr key={h.id} className={picked?.id === h.id ? 'row-on' : undefined}>
                  <td>
                    {h.nickname}
                    {h.placeholder ? <Badge tone="muted">占位</Badge> : null}
                  </td>
                  <td>{h.phone ?? '—'}</td>
                  <td>{h.username ?? '—'}</td>
                  <td>{h.orderCount}</td>
                  <td>{h.paidSum ? `¥${(h.paidSum / 100).toLocaleString()}` : '—'}</td>
                  <td>
                    <button className="link-btn" onClick={() => pick(h)}>
                      就是这位
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        <p className="field-hint">
          {picked
            ? `已选：${picked.nickname}${picked.phone ? ` · ${picked.phone}` : ''}${picked.placeholder ? '（占位账号，登录后自动转正）' : ''}`
            : '搜不到说明他还没登录过，直接在下面填手机号建单，系统会建一个占位账号。'}
        </p>
      </Card>

      <Card>
        <div className="card-title">第二步：这单怎么拍的</div>
        <div className="form-grid">
          <label className="field">
            <span className="field-label">拍摄日期</span>
            <input className="input" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">开始时间</span>
            <input className="input" type="time" value={form.slotStart} onChange={(e) => setForm({ ...form, slotStart: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">摄影师</span>
            <select className="input" value={form.photographer} onChange={(e) => setForm({ ...form, photographer: e.target.value as 'qinglin' | 'xiaqi' })}>
              <option value="qinglin">青麟</option>
              <option value="xiaqi">夏七</option>
            </select>
          </label>
          <label className="field">
            <span className="field-label">套系</span>
            <select className="input" value={form.packageId} onChange={(e) => setForm({ ...form, packageId: e.target.value })}>
              <option value="">按服务类型取默认</option>
              {packages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · ¥{(p.price / 100).toFixed(0)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">客户称呼</span>
            <input className="input" value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} placeholder="张女士" />
          </label>
          <label className="field">
            <span className="field-label">手机号</span>
            <input className="input" value={form.contactPhone} onChange={(e) => setForm({ ...form, contactPhone: e.target.value })} placeholder="13800001111" />
          </label>
          <label className="field">
            <span className="field-label">现在已经走到哪一步</span>
            <select className="input" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as (typeof STATUS_OPTIONS)[number]['key'] })}>
              {STATUS_OPTIONS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">已经收到（元）</span>
            <input className="input" value={form.paidYuan} onChange={(e) => setForm({ ...form, paidYuan: e.target.value })} placeholder="0 或 238" />
          </label>
          <label className="field">
            <span className="field-label">地点</span>
            <input className="input" value={form.locationDetail} onChange={(e) => setForm({ ...form, locationDetail: e.target.value })} placeholder="朝阳公园北门" />
          </label>
          <label className="field">
            <span className="field-label">备注</span>
            <input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="微信定的，定金已收现金" />
          </label>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button variant="primary" onClick={() => void submit()} disabled={busy}>
            补录这张单
          </Button>
        </div>
        <p className="field-hint">
          补录的单同样占档期（撞档会拦），同样进订单列表与统计；差异只在「已收金额」——历史单常常是一次性付清的。
        </p>
      </Card>

      <Card>
        <div className="card-title">还没认领的占位账号</div>
        {placeholders.length === 0 ? (
          <Empty title="没有占位账号" hint="补录时填了手机号但客户还没登录，就会出现在这里。" />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>占位账号</th>
                <th>手机号</th>
                <th>单数</th>
                <th>金额</th>
                <th>建立时间</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {placeholders.map((p) => (
                <tr key={p.id}>
                  <td>{p.nickname}</td>
                  <td>{p.phone ?? '—'}</td>
                  <td>{p.orderCount}</td>
                  <td>{p.totalSum ? `¥${(p.totalSum / 100).toLocaleString()}` : '—'}</td>
                  <td className="muted">{p.createdAt.slice(0, 10)}</td>
                  <td>
                    <button className="link-btn" onClick={() => void merge(p)} disabled={busy}>
                      并入上面选中的人
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="field-hint">
          客户用这个手机号登录时系统会自动合并，不用手动点。这里的按钮是给"客户换了手机号/录错号"兜底用的。
        </p>
      </Card>
    </div>
  )
}
