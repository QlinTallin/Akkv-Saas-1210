import { useEffect, useMemo, useState } from 'react'
import { api, ApiError, type CouponAdmin } from '../api'
import { Badge, Button, Card, Empty, Field, yuan } from '../ui'

/**
 * 优惠券与营销
 *
 * 两种发放方式，共用同一张券模板：
 *   公开券 —— 客户在"我的-优惠券"里自己领，库存有限就先到先得
 *   券码券 —— 生成 CDK 印在物料/卡片上，谁拿到谁用（漫展现场主要靠这个）
 */
export default function Coupons() {
  const [list, setList] = useState<CouponAdmin[] | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const [form, setForm] = useState({
    name: '',
    type: 'amount' as 'amount' | 'percent',
    value: '30',
    minAmount: '0',
    validFrom: today(),
    validTo: plusDays(today(), 30),
    targetType: 'all' as 'all' | 'zhengpian' | 'changzhao',
    stock: '0',
    /** 券码券：不出现在客户列表里，只能输这个码兑换 */
    codeOnly: false,
    code: '',
  })

  const [genFor, setGenFor] = useState<CouponAdmin | null>(null)
  const [genCount, setGenCount] = useState('20')
  const [genPrefix, setGenPrefix] = useState('QZP')
  const [codes, setCodes] = useState<{ code: string; status: string }[] | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [grantFor, setGrantFor] = useState<CouponAdmin | null>(null)
  const [grantPhone, setGrantPhone] = useState('')

  async function reload() {
    setBusy(true)
    setError('')
    try {
      setList(await api.adminCoupons())
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void reload()
    // 只在进入页面时拉一次，之后每步操作都会自己刷新
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const stats = useMemo(() => {
    const rows = list ?? []
    return {
      total: rows.length,
      active: rows.filter((r) => r.active).length,
      claimed: rows.reduce((s, r) => s + r.claimed, 0),
      used: rows.reduce((s, r) => s + r.used, 0),
    }
  }, [list])

  async function create() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const id = await api.createCoupon({
        name: form.name.trim(),
        type: form.type,
        // 界面按"元"输入，接口按"分"接收 —— 少乘这一百就是 ¥30 显示成 ¥0.3
        value: form.type === 'amount' ? Math.round(Number(form.value) * 100) : Math.round(Number(form.value)),
        minAmount: Math.round(Number(form.minAmount) * 100),
        validFrom: form.validFrom,
        validTo: form.validTo,
        targetType: form.targetType,
        stock: Number(form.stock),
        codeOnly: form.codeOnly,
        code: form.code.trim() ? form.code.trim().toUpperCase() : undefined,
      })
      setNotice(`已创建${form.codeOnly ? '（券码券，只能凭码兑换）' : ''}，券 id ${id.id}`)
      setForm({ ...form, name: '', value: form.type === 'percent' ? '88' : '30' })
      await reload()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  async function removeCoupon(c: CouponAdmin) {
    if (!window.confirm(`删除「${c.name}」？领过的券不能删，只能下架。`)) return
    setBusy(true)
    setError('')
    try {
      await api.deleteCoupon(c.id)
      setNotice(`已删除「${c.name}」`)
      await reload()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  async function toggle(c: CouponAdmin) {
    setBusy(true)
    try {
      await api.patchCoupon(c.id, { active: !c.active })
      await reload()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  async function generate() {
    if (!genFor) return
    setBusy(true)
    setError('')
    try {
      const r = await api.generateCodes(genFor.id, Number(genCount), genPrefix.trim().toUpperCase())
      setNotice(`已生成 ${r.created} 个券码，前 3 个：${r.codes.slice(0, 3).join(' / ')}`)
      setCodes(await api.couponCodes(genFor.id))
      await reload()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  async function grant() {
    if (!grantFor) return
    setBusy(true)
    setError('')
    try {
      await api.grantCoupon(grantFor.id, grantPhone.trim())
      setNotice(`已把「${grantFor.name}」发给 ${grantPhone}`)
      setGrantPhone('')
      setGrantFor(null)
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
          <h1 className="page-title">优惠券与券码</h1>
          <p className="page-desc">
            公开券由客户自己领，券码券印在物料上现场发。两者共用一张模板，所以这里只管"发多少、被用了多少"。
          </p>
        </div>
        <div className="toolbar">
          <Button variant="primary" onClick={() => setFormOpen(true)}>
            新建优惠券
          </Button>
          <Button onClick={() => void reload()} loading={busy}>
            刷新
          </Button>
        </div>
      </div>

      {error ? <p className="error-text">{error}</p> : null}
      {notice ? <p className="ok-text">{notice}</p> : null}

      <div className="grid grid-3">
        <Card className="stat lavender">
          <div className="stat-label">券模板</div>
          <div className="stat-value">{stats.total}</div>
          <div className="stat-hint">在架 {stats.active} 张</div>
        </Card>
        <Card className="stat mist">
          <div className="stat-label">已领取</div>
          <div className="stat-value">{stats.claimed}</div>
          <div className="stat-hint">含领券中心与券码兑换</div>
        </Card>
        <Card className="stat sage">
          <div className="stat-label">已核销</div>
          <div className="stat-value">{stats.used}</div>
          <div className="stat-hint">已抵扣到订单的券</div>
        </Card>
      </div>

      {formOpen ? (
        <>
          <div className="drawer-mask" onClick={() => setFormOpen(false)} />
          <aside className="drawer">
            <div className="drawer-head">
              <b>新建优惠券</b>
              <button type="button" className="icon-btn" onClick={() => setFormOpen(false)} aria-label="关闭">
                ✕
              </button>
            </div>
            <div className="drawer-body">
              <div className="stack">
        <div className="split">
          <Field label="名称" value={form.name} onChange={(v) => setForm({ ...form, name: v })} placeholder="如 漫展现场立减 30" />
          <label className="field">
            <span className="field-label">类型</span>
            <select
              className="input"
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value as 'amount' | 'percent' })}
            >
              <option value="amount">立减（元）</option>
              <option value="percent">折扣（88 = 88 折）</option>
            </select>
          </label>
          <Field
            label={form.type === 'amount' ? '立减金额' : '折扣百分比'}
            value={form.value}
            onChange={(v) => setForm({ ...form, value: v })}
            hint={form.type === 'amount' ? '单位：元。填 30 表示减 30 元' : '填 88 表示打 88 折'}
          />
          <Field
            label="门槛（元）"
            value={form.minAmount}
            onChange={(v) => setForm({ ...form, minAmount: v })}
            hint="0 = 无门槛"
          />
          <Field label="开始日" value={form.validFrom} onChange={(v) => setForm({ ...form, validFrom: v })} />
          <Field label="结束日" value={form.validTo} onChange={(v) => setForm({ ...form, validTo: v })} />
          <label className="field">
            <span className="field-label">适用</span>
            <select
              className="input"
              value={form.targetType}
              onChange={(e) => setForm({ ...form, targetType: e.target.value as typeof form.targetType })}
            >
              <option value="all">不限</option>
              <option value="zhengpian">仅正片</option>
              <option value="changzhao">仅场照</option>
            </select>
          </label>
          <Field
            label="库存"
            value={form.stock}
            onChange={(v) => setForm({ ...form, stock: v })}
            hint="0 = 不限量"
          />
          <label className="field">
            <span className="field-label">发放方式</span>
            <select
              className="input"
              value={form.codeOnly ? 'code' : 'public'}
              onChange={(e) => setForm({ ...form, codeOnly: e.target.value === 'code' })}
            >
              <option value="public">公开券（客户自己领）</option>
              <option value="code">券码券（只能凭码兑换）</option>
            </select>
          </label>
          <Field
            label="券码"
            value={form.code}
            onChange={(v) => setForm({ ...form, code: v })}
            placeholder={form.codeOnly ? '如 MZ2026VIP' : '券码券必填'}
            hint={form.codeOnly ? '客户在优惠券页输入这段码领取；不填无法创建' : '公开券可留空'}
          />
        </div>
        <div className="row-actions" style={{ marginTop: 12 }}>
          <Button variant="primary" onClick={() => void create()} disabled={!form.name.trim()} loading={busy}>
            创建
          </Button>
        </div>
              </div>
            </div>
          </aside>
        </>
      ) : null}

      <Card>
        <h2 className="card-title">券列表</h2>
        {list === null ? (
          <p className="muted">加载中…</p>
        ) : list.length === 0 ? (
          <Empty title="还没有券" hint="先在上面建一张，再生成券码或让客户自己领" />
        ) : (
          <table className="table coupon-table">
            {/* 固定列宽：表头与内容同一套（styles.css 里 .coupon-table 用 table-layout: fixed） */}
            <colgroup>
              <col style={{ width: '22%' }} />
              <col style={{ width: '8%' }} />
              <col style={{ width: '16%' }} />
              <col style={{ width: '11%' }} />
              <col style={{ width: '11%' }} />
              <col style={{ width: '7%' }} />
              <col style={{ width: '25%' }} />
            </colgroup>
            <thead>
              <tr>
                <th>名称 / 类型</th>
                <th className="num">面额</th>
                <th className="num">有效期</th>
                <th className="num">领取 / 核销</th>
                <th className="num">券码</th>
                <th className="center">状态</th>
                <th className="center">操作</th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id}>
                  <td>
                    <strong>{c.name}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {c.targetType === 'all' ? '不限套系' : c.targetType === 'zhengpian' ? '仅正片' : '仅场照'}
                      {c.minAmount > 0 ? ` · 满 ${yuan(c.minAmount)} 可用` : ' · 无门槛'}
                    </div>
                    <div style={{ marginTop: 4 }}>
                      {c.codeOnly ? <Badge tone="info">券码券 {c.code ?? '（无码）'}</Badge> : <Badge tone="muted">公开券</Badge>}
                    </div>
                  </td>
                  <td className="num">
                    {c.type === 'amount' ? `-${yuan(c.value)}` : `${(c.value / 10).toFixed(1)} 折`}
                  </td>
                  <td className="num">
                    {c.validFrom} → {c.validTo}
                  </td>
                  <td className="num">
                    {c.claimed}
                    {c.stock > 0 ? ` / ${c.stock}` : ' / 不限'} · 用 {c.used}
                  </td>
                  <td className="num">
                    {c.codes.total > 0 ? `${c.codes.unused} 未用 / ${c.codes.total}` : '未生成'}
                  </td>
                  <td>{c.active ? <Badge tone="ok">在架</Badge> : <Badge tone="muted">已下架</Badge>}</td>
                  <td>
                    <div className="row-actions">
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setGenFor(c)
                          setCodes(null)
                        }}
                      >
                        生成券码
                      </Button>
                      <Button variant="ghost" onClick={() => setGrantFor(c)}>
                        发一张
                      </Button>
                      <Button variant="ghost" onClick={() => void removeCoupon(c)}>
                        删除
                      </Button>
                      <Button variant="ghost" onClick={() => void toggle(c)}>
                        {c.active ? '下架' : '上架'}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {genFor ? (
        <Card>
          <h2 className="card-title">为「{genFor.name}」生成券码</h2>
          <p className="muted" style={{ marginTop: -6 }}>
            券码不含 O / 0 / I / 1，客户照着物料念不会错。
          </p>
          <div className="split">
            <Field label="数量" value={genCount} onChange={setGenCount} hint="一次最多 500 个" />
            <Field label="前缀" value={genPrefix} onChange={setGenPrefix} hint="大写字母或数字，印在卡片上的识别前缀" />
          </div>
          <div className="row-actions" style={{ marginTop: 12 }}>
            <Button variant="primary" onClick={() => void generate()} loading={busy}>
              生成
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                void api.couponCodes(genFor.id).then(setCodes)
              }}
            >
              查看已有券码
            </Button>
            <Button variant="ghost" onClick={() => setGenFor(null)}>
              收起
            </Button>
          </div>
          {codes ? (
            <div className="list-row" style={{ maxHeight: 260, overflow: 'auto', marginTop: 12 }}>
              {codes.map((c) => (
                <div key={c.code} className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="num">{c.code}</span>
                  <span>{c.status === 'used' ? <Badge tone="muted">已用</Badge> : <Badge tone="info">未用</Badge>}</span>
                </div>
              ))}
            </div>
          ) : null}
        </Card>
      ) : null}

      {grantFor ? (
        <Card>
          <h2 className="card-title">把「{grantFor.name}」发给某个手机号</h2>
          <p className="muted" style={{ marginTop: -6 }}>
            用于补偿、漏发这类只能人工处理的情况。对方必须已经在小程序登录过一次（否则没有账号）。
          </p>
          <div className="split">
            <Field label="手机号" value={grantPhone} onChange={setGrantPhone} placeholder="1xxxxxxxxxx" />
          </div>
          <div className="row-actions" style={{ marginTop: 12 }}>
            <Button variant="primary" onClick={() => void grant()} disabled={grantPhone.trim().length !== 11} loading={busy}>
              发送
            </Button>
            <Button variant="ghost" onClick={() => setGrantFor(null)}>
              取消
            </Button>
          </div>
        </Card>
      ) : null}
    </>
  )
}

function messageOf(e: unknown): string {
  if (e instanceof ApiError) return `${e.message}${e.code ? `（${e.code}）` : ''}`
  return e instanceof Error ? e.message : String(e)
}

function today(): string {
  const d = new Date(Date.now() + 8 * 3600_000)
  return d.toISOString().slice(0, 10)
}

function plusDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00+08:00`)
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}
