import { useState } from 'react'
import { api, ApiError, type Order, type PhotoPackage } from '../../api'
import { Badge, Button, Empty, Field, STATUS_META, yuan } from '../../ui'

/**
 * 当天订单：看、改、加。
 *
 * 为什么单独一个组件：这一块和"排班（空单排期）"是两件事，
 * 混在一起时改时段会连带重渲染订单列表，操作一会儿就乱。
 */
export default function DayOrders({
  date,
  photographer,
  orders,
  packages,
  onChanged,
  bare = false,
}: {
  date: string
  photographer: 'qinglin' | 'xiaqi'
  orders: Order[]
  packages: PhotoPackage[]
  onChanged: () => void | Promise<void>
  /** 嵌进别的卡片时不再套一层 .rail-card（0.5.4「今天」合并卡用） */
  bare?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [form, setForm] = useState({ name: '', phone: '', packageId: '', start: '10:00', note: '' })

  const pkg = packages.find((p) => p.id === form.packageId) ?? packages[0]

  async function create() {
    if (!pkg) {
      setMsg('先把套系选上')
      return
    }
    setBusy('create')
    setMsg('')
    try {
      await api.createManualOrder({
        photographer,
        date,
        slotStart: form.start,
        packageId: pkg.id,
        contactName: form.name.trim() || undefined,
        contactPhone: form.phone.trim() || undefined,
        note: form.note.trim() || undefined,
      })
      setMsg('已建单，客户在小程序里能看到这张单')
      setOpen(false)
      setForm({ name: '', phone: '', packageId: pkg.id, start: '10:00', note: '' })
      await onChanged()
    } catch (e) {
      const err = e as ApiError
      setMsg(err.status === 409 ? '这个时段已经被占了，换个开始时间' : err.message || '建单失败')
    } finally {
      setBusy('')
    }
  }

  async function reschedule(order: Order) {
    const start = window.prompt(`把 ${order.contactName} 的拍摄改到几点？（格式 14:00）`, order.slotStart ?? '10:00')
    if (!start) return
    setBusy(order.id)
    setMsg('')
    try {
      const minutes = Math.max(30, order.durationMin ?? 120)
      const [h, m] = start.split(':').map((x) => Number(x) || 0)
      const total = h * 60 + m + minutes
      const end = `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
      await api.rescheduleOrder(order.id, { date, slotStart: start, slotEnd: end })
      setMsg('已改时间')
      await onChanged()
    } catch (e) {
      setMsg((e as ApiError).message || '改签失败')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className={bare ? 'sched-orders' : 'rail-card'}>
      <div className={bare ? 'sched-orders-title' : 'rail-title'}>
        {bare ? '订单' : '当天订单'} <i>{orders.length} 张</i>
        <button className="link-btn" onClick={() => setOpen((v) => !v)}>
          {open ? '收起' : '+ 建单'}
        </button>
      </div>

      {open ? (
        <div className="stack" style={{ gap: 8, marginBottom: 10 }}>
          <div className="row" style={{ gap: 8 }}>
            <Field label="称呼" value={form.name} onChange={(v) => setForm({ ...form, name: v })} placeholder="张女士" />
            <Field label="手机号" value={form.phone} onChange={(v) => setForm({ ...form, phone: v })} placeholder="选填" />
          </div>
          <div className="row" style={{ gap: 8 }}>
            <label className="field-block" style={{ flex: 1 }}>
              <span>套系</span>
              <select className="input" value={form.packageId || pkg?.id || ''} onChange={(e) => setForm({ ...form, packageId: e.target.value })}>
                {packages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {yuan(p.price)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field-block" style={{ width: 120 }}>
              <span>开始</span>
              <input className="input" type="time" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
            </label>
          </div>
          <Field label="备注" value={form.note} onChange={(v) => setForm({ ...form, note: v })} placeholder="微信定的，定金明天转" />
          <div className="row" style={{ gap: 8 }}>
            <Button variant="primary" loading={busy === 'create'} onClick={() => void create()}>
              建立订单
            </Button>
            <span className="muted" style={{ fontSize: 11.5 }}>
              建完状态是「待付定金」，和客户自助下单一样
            </span>
          </div>
        </div>
      ) : null}

      {orders.length === 0 ? (
        <Empty title="这天还没有订单" hint="先在上面排好时段，客户就能约；临时来的客人用「+ 建单」。" />
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          {orders.map((o) => (
            <div key={o.id} className="list-item" style={{ alignItems: 'flex-start' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 12.5 }}>
                  {o.slotStart ?? '--'}–{o.slotEnd ?? '--'} · {o.contactName ?? '客户'}
                </div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  {o.packageName} · {o.contactPhone || '无手机号'} · {yuan(o.totalAmount)}
                </div>
                {detailId === o.id ? (
                  <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                    应收 {yuan(o.totalAmount)} / 已付 {yuan(o.paidAmount)} / 待付 {yuan(o.totalAmount - o.paidAmount)}
                    <br />
                    {o.locationDetail || '地点未填'} · {o.note || '无备注'}
                  </div>
                ) : null}
              </div>
              <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                <Badge tone={STATUS_META[o.status]?.tone as never}>{STATUS_META[o.status]?.label ?? o.status}</Badge>
                <button className="link-btn" onClick={() => setDetailId(detailId === o.id ? null : o.id)}>
                  {detailId === o.id ? '收起' : '详情'}
                </button>
                <button className="link-btn" disabled={busy === o.id} onClick={() => void reschedule(o)}>
                  改时间
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {msg ? <div className="hold-msg">{msg}</div> : null}
    </div>
  )
}
