import { useEffect, useMemo, useState } from 'react'
import { api, ApiError, type AdminEquipment, type EquipmentStatus, type EquipmentUsageRow } from '../api'
import { Button, Card, Empty, Field, yuan } from '../ui'
import { getPref, setPref } from '../lib/prefs'

const STATUS_META: Record<EquipmentStatus, { label: string; cls: string }> = {
  in_use: { label: '使用中', cls: 'tone-ok' },
  repairing: { label: '维修中', cls: 'tone-warn' },
  sold: { label: '已出售', cls: 'tone-muted' },
}

const CATEGORIES: { key: AdminEquipment['category']; label: string; hint: string }[] = [
  { key: 'body', label: '机身', hint: '相机机身' },
  { key: 'lens', label: '镜头', hint: '定焦 / 变焦' },
  { key: 'light', label: '灯光', hint: '灯 / 柔光箱 / 反光板' },
  { key: 'gear', label: '附件', hint: '稳定器 / 存储 / 电池' },
]

/**
 * 收益口径。
 *
 * 三种口径的差别只在"一张单的收入怎么分给这几台设备"：
 *   次数法 —— 平分（同一场的设备功劳一样大，最保守）
 *   原值法 —— 按购入价加权（贵的机器干重活）
 *   时长法 —— 按角色加权（主机 1 / 副机 0.6 / 备机 0.3，再按时长归一）
 * 口径会得出互相矛盾的结论，所以让用户自己选，存进个人偏好。
 */
type Method = 'times' | 'value' | 'duration'

const METHOD_LABEL: Record<Method, string> = {
  times: '按出场次数',
  value: '按购入价',
  duration: '按角色时长',
}

const ROLE_WEIGHT: Record<EquipmentUsageRow['role'], number> = { primary: 1, extra: 0.6, backup: 0.3 }

/**
 * 设备与资产（一张卡片一件事）
 *
 * 以前这里分成「台账」「价值」两个 tab：录设备在一页，看回本在另一页，切来切去才知道
 * 这台机器值不值得留。现在合并成一张设备卡：上面是身份和状态，下面是回本进度与单场
 * 成本，点开就在原地改价格与状态 —— 不用跳页。
 */
export default function Devices() {
  const [equipment, setEquipment] = useState<AdminEquipment[] | null>(null)
  const [usage, setUsage] = useState<EquipmentUsageRow[]>([])
  const [demo, setDemo] = useState(0)
  const [method, setMethod] = useState<Method>((getPref('costMethod', 'times') as Method) ?? 'times')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<AdminEquipment | null>(null)
  const [form, setForm] = useState({ name: '', category: 'body' as AdminEquipment['category'], brand: '' })

  async function reload() {
    try {
      const r = await api.equipmentUsage()
      setEquipment(r.equipment)
      setUsage(r.usage)
      setDemo(r.demoOrders)
    } catch (e) {
      setError(messageOf(e))
    }
  }

  useEffect(() => {
    void reload()
  }, [])

  /** 每台设备分到的钱：同一张单里按当前口径在几台设备之间分 */
  const stats = useMemo(() => {
    const byOrder = new Map<string, EquipmentUsageRow[]>()
    for (const u of usage) {
      const arr = byOrder.get(u.orderId) ?? []
      arr.push(u)
      byOrder.set(u.orderId, arr)
    }
    const priceOf = (id: string) => equipment?.find((e) => e.id === id)?.purchasePrice ?? 0
    const acc = new Map<string, { revenue: number; count: number; last?: string }>()
    for (const u of usage) {
      const cur = acc.get(u.equipmentId) ?? { revenue: 0, count: 0 }
      cur.count += 1
      if (!cur.last || u.date > cur.last) cur.last = u.date

      const group = byOrder.get(u.orderId) ?? []
      let share: number
      if (method === 'times') {
        share = u.totalAmount / Math.max(1, group.length)
      } else if (method === 'value') {
        const total = group.reduce((s, g) => s + priceOf(g.equipmentId), 0)
        const mine = priceOf(u.equipmentId)
        share = total > 0 ? (u.totalAmount * mine) / total : u.totalAmount / group.length
      } else {
        const total = group.reduce((s, g) => s + ROLE_WEIGHT[g.role] * g.durationMin, 0)
        const mine = ROLE_WEIGHT[u.role] * u.durationMin
        share = total > 0 ? (u.totalAmount * mine) / total : u.totalAmount / group.length
      }
      cur.revenue += share
      acc.set(u.equipmentId, cur)
    }
    return acc
  }, [usage, equipment, method])

  const rows = useMemo(() => {
    return (equipment ?? []).map((e) => {
      const s = stats.get(e.id)
      const price = e.purchasePrice ?? 0
      const months = e.expectMonths ?? 48
      const boughtAt = e.purchasedAt ? new Date(e.purchasedAt) : null
      const usedMonths = boughtAt
        ? Math.max(0, Math.min(months, (Date.now() - boughtAt.getTime()) / (30.4 * 86_400_000)))
        : months
      const depreciated = price ? Math.round((price * usedMonths) / months) : 0
      const sunk = depreciated + (e.maintenanceCost ?? 0)
      const count = s?.count ?? 0
      const revenue = Math.round(s?.revenue ?? 0)
      return {
        e,
        count,
        revenue,
        price,
        sunk,
        perUse: count > 0 ? Math.round(sunk / count) : null,
        payback: price > 0 ? Math.min(999, Math.round((revenue / price) * 100)) : null,
        active: (e.status ?? 'in_use') !== 'sold',
      }
    })
  }, [equipment, stats])

  const totals = useMemo(() => {
    const invested = rows.reduce((s, r) => s + r.price, 0)
    const earned = rows.reduce((s, r) => s + r.revenue, 0)
    return {
      invested,
      earned,
      active: rows.filter((r) => r.active).length,
      sold: rows.filter((r) => !r.active).length,
      rate: invested > 0 ? Math.round((earned / invested) * 100) : null,
    }
  }, [rows])

  const byCategory = useMemo(() => {
    const map = new Map<AdminEquipment['category'], typeof rows>()
    for (const c of CATEGORIES) map.set(c.key, [])
    for (const r of rows) map.get(r.e.category)?.push(r)
    return map
  }, [rows])

  async function savePatch(id: string, patch: Record<string, unknown>) {
    setBusy(true)
    setError('')
    try {
      await api.patchEquipment(id, patch)
      setNotice('已保存')
      setEditing(null)
      await reload()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  async function add() {
    setBusy(true)
    setError('')
    try {
      await api.createEquipment({ ...form, sort: (equipment?.length ?? 0) + 1 })
      setForm({ name: '', category: form.category, brand: '' })
      setNotice('已添加')
      await reload()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string) {
    setBusy(true)
    setError('')
    try {
      await api.deleteEquipment(id)
      setNotice('已删除')
      setEditing(null)
      await reload()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">设备与资产</h1>
          <p className="page-desc">
            一张卡片说清一台机器：值多少钱、出场几次、摊到每单多少、回本了没有。点卡片就能改状态和价格。
          </p>
        </div>
        <div className="row-actions">
          <div className="chips">
            {(Object.keys(METHOD_LABEL) as Method[]).map((m) => (
              <button
                key={m}
                className={`chip ${method === m ? 'active' : ''}`}
                onClick={() => {
                  setMethod(m)
                  setPref('costMethod', m)
                }}
              >
                {METHOD_LABEL[m]}
              </button>
            ))}
          </div>
          <Button onClick={() => void reload()} loading={busy}>
            刷新
          </Button>
        </div>
      </div>

      {error ? <p className="error-text">{error}</p> : null}
      {notice ? <p className="ok-text">{notice}</p> : null}

      <div className="grid grid-4">
        <Card style={{ borderLeft: '3px solid var(--sage)' }}>
          <div className="stat-label">在用设备</div>
          <div className="stat-value">{totals.active}</div>
          <div className="stat-hint">{totals.sold > 0 ? `已出售 ${totals.sold} 台` : '全部在役'}</div>
        </Card>
        <Card style={{ borderLeft: '3px solid var(--lavender)' }}>
          <div className="stat-label">设备总投入</div>
          <div className="stat-value">{totals.invested ? yuan(totals.invested) : '—'}</div>
          <div className="stat-hint">{rows.filter((r) => r.price > 0).length} 台登记了购入价</div>
        </Card>
        <Card style={{ borderLeft: '3px solid var(--mist)' }}>
          <div className="stat-label">这些机器赚回来</div>
          <div className="stat-value">{totals.earned ? yuan(totals.earned) : '—'}</div>
          <div className="stat-hint">按「{METHOD_LABEL[method]}」分摊{demo > 0 ? ` · 含 ${demo} 张演示单` : ''}</div>
        </Card>
        <Card style={{ borderLeft: '3px solid var(--primary)' }}>
          <div className="stat-label">整体回本</div>
          <div className="stat-value">{totals.rate === null ? '—' : `${totals.rate}%`}</div>
          <div className="stat-hint">已赚回 ÷ 总投入</div>
        </Card>
      </div>

      <Card>
        <h2 className="card-title">添加设备</h2>
        <div className="split">
          <Field label="名称" value={form.name} onChange={(v) => setForm({ ...form, name: v })} placeholder="如 A7R5" />
          <label className="field">
            <span className="field-label">分类</span>
            <select
              className="input"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value as AdminEquipment['category'] })}
            >
              {CATEGORIES.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <Field label="品牌" value={form.brand} onChange={(v) => setForm({ ...form, brand: v })} placeholder="Sony / Canon / Godox" />
        </div>
        <div className="row-actions" style={{ marginTop: 12 }}>
          <Button variant="primary" disabled={busy || !form.name.trim()} onClick={() => void add()}>
            添加
          </Button>
        </div>
      </Card>

      {equipment === null ? (
        <Card>
          <p className="muted">加载中…</p>
        </Card>
      ) : equipment.length === 0 ? (
        <Card>
          <Empty title="还没有设备" hint="先把机身和常用镜头录进来，客户看设备页才有内容" />
        </Card>
      ) : (
        CATEGORIES.map((c) => {
          const items = byCategory.get(c.key) ?? []
          if (items.length === 0) return null
          return (
            <Card key={c.key}>
              <h2 className="card-title">
                {c.label} <span className="muted" style={{ fontWeight: 400 }}>共 {items.length} 件</span>
              </h2>
              <div className="dev-cards">
                {items.map((r) => {
                  const st = STATUS_META[(r.e.status ?? 'in_use') as EquipmentStatus]
                  const picked = editing?.id === r.e.id
                  return (
                    <button
                      key={r.e.id}
                      className={`dev-card ${picked ? 'picked' : ''}`}
                      onClick={() => setEditing(picked ? null : r.e)}
                    >
                      <div className="dev-card-top">
                        <span className={`dev-dot ${c.key}`} />
                        <b className="dev-card-name" title={r.e.name}>
                          {r.e.name}
                        </b>
                        <span className={`pill-dot ${st.cls}`}>{st.label}</span>
                      </div>
                      <div className="dev-card-sub">
                        {c.label}
                        {r.e.brand ? ` · ${r.e.brand}` : ''}
                      </div>
                      <div className="dev-bar" title={r.price ? `已回本 ${r.payback}%` : '没登记购入价'}>
                        <i style={{ width: `${Math.min(100, r.payback ?? 0)}%` }} />
                      </div>
                      <div className="dev-card-foot">
                        <span>{r.price ? `回本 ${r.payback}%` : '未登记价格'}</span>
                        <span>{r.count} 次出场</span>
                      </div>
                      <div className="dev-card-foot muted">
                        <span>持有 {r.sunk ? yuan(r.sunk) : '—'}</span>
                        <span>单场 {r.perUse === null ? '—' : yuan(r.perUse)}</span>
                      </div>
                    </button>
                  )
                })}
              </div>
            </Card>
          )
        })
      )}

      {editing ? (
        <DeviceEditor
          item={editing}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={(patch) => void savePatch(editing.id, patch)}
          onDelete={() => void remove(editing.id)}
        />
      ) : null}
    </>
  )
}

/** 点开卡片后的编辑面板：状态、钱、折旧，全在这一处改 */
function DeviceEditor({
  item,
  busy,
  onClose,
  onSave,
  onDelete,
}: {
  item: AdminEquipment
  busy: boolean
  onClose: () => void
  onSave: (patch: Record<string, unknown>) => void
  onDelete: () => void
}) {
  const [status, setStatus] = useState<EquipmentStatus>((item.status ?? 'in_use') as EquipmentStatus)
  const [statusNote, setStatusNote] = useState(item.statusNote ?? '')
  const [price, setPrice] = useState(item.purchasePrice ? String(item.purchasePrice / 100) : '')
  const [bought, setBought] = useState(item.purchasedAt ?? '')
  const [months, setMonths] = useState(String(item.expectMonths ?? 48))
  const [maintain, setMaintain] = useState(String((item.maintenanceCost ?? 0) / 100))

  return (
    <>
      <div className="dev-sheet-mask" onClick={onClose} />
      <aside className="dev-sheet" role="dialog" aria-label={`设备详情 ${item.name}`}>
        <div className="dev-sheet-head">
          <div style={{ minWidth: 0 }}>
            <b>设备详情 · {item.name}</b>
            <p className="muted" style={{ fontSize: 12, margin: '2px 0 0' }}>
              状态影响客户能不能约到这台机器；价格与折旧只影响回本数字。
            </p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>

        <div className="stack">
          <label className="field">
            <span className="field-label">状态</span>
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value as EquipmentStatus)}>
              {(Object.keys(STATUS_META) as EquipmentStatus[]).map((k) => (
                <option key={k} value={k}>
                  {STATUS_META[k].label}
                </option>
              ))}
            </select>
          </label>
          <Field label="状态备注（维修中写原因）" value={statusNote} onChange={setStatusNote} placeholder="如：快门组件返厂" />
          <Field label="购入价（元）" value={price} onChange={setPrice} placeholder="如 16800" />
          <label className="field">
            <span className="field-label">购入日期</span>
            <input className="input" type="date" value={bought} onChange={(e) => setBought(e.target.value)} />
          </label>
          <Field label="预计用几个月摊完" value={months} onChange={setMonths} placeholder="机身 48 / 镜头 60" />
          <Field label="累计维修保养（元）" value={maintain} onChange={setMaintain} placeholder="0" />
        </div>

        <div className="dev-sheet-foot">
          <Button
            variant="primary"
            disabled={busy}
            onClick={() =>
              onSave({
                status,
                statusNote: statusNote || null,
                purchasePrice: price ? Math.round(Number(price) * 100) : null,
                purchasedAt: bought || null,
                expectMonths: Number(months) || 48,
                maintenanceCost: maintain ? Math.round(Number(maintain) * 100) : 0,
              })
            }
          >
            保存
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onDelete}>
            删除
          </Button>
        </div>
      </aside>
    </>
  )
}

function messageOf(e: unknown): string {
  if (e instanceof ApiError) return `${e.message}${e.code ? `（${e.code}）` : ''}`
  return e instanceof Error ? e.message : String(e)
}
