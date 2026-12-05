import { useCallback, useEffect, useState } from 'react'
import { api, isContentDraftMode, type Settings } from '../api'
import { Button, Card } from '../ui'

/**
 * 营业与规则：营业时间 / 定金比例 / 预约须知。
 *
 * 0.6.9 从「设置」页搬到这里——设置页只留管理动作，不再重复编辑小程序内容。
 * 这三个小对象存在 settings 表里，小程序真正读的是：
 *   - businessHours             → 排期页能约的时段（services/schedule.ts）
 *   - payment.depositRate       → 下单定金
 *   - policies['booking.tips_brief'] → 预约页 4 条摘要
 *   - policies['booking.tips']       → 预约须知页全文
 *
 * 保存走 api.saveSettings()。内容页开着全局草稿态时，请求会被 ep() 改写到
 * /api/admin/content/draft/settings —— 先存草稿，点「发布草稿」才对客户生效。
 */

type BusinessHours = NonNullable<Settings['businessHours']>
type Payment = NonNullable<Settings['payment']>

interface RulesValues {
  businessHours: Partial<BusinessHours>
  payment: Partial<Payment>
  policies: Record<string, string>
}

interface RulesForm {
  hours: string
  deposit: string
  tipsBrief: string
  tipsFull: string
}

const HOURS_RE = /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/

/** 缺字段时的兜底，和后端 services/schedule.ts 的 DEFAULT_HOURS 对齐 */
const DEFAULT_HOURS: BusinessHours = {
  opensAt: '10:00',
  closesAt: '19:00',
  defaultDurationMin: 120,
  defaultBufferMin: 30,
  minSellableMin: 30,
  closedWeekdays: [1],
}

/** 线上值 + 草稿值 → 三个小对象（草稿是整块替换，所以逐层合并，缺的字段回落线上值） */
function mergeValues(base: Settings, draft: Partial<Settings> | null): RulesValues {
  return {
    businessHours: { ...(base.businessHours ?? {}), ...(draft?.businessHours ?? {}) },
    payment: { ...(base.payment ?? {}), ...(draft?.payment ?? {}) },
    policies: { ...(base.policies ?? {}), ...(draft?.policies ?? {}) },
  }
}

function toForm(values: RulesValues): RulesForm {
  const bh = values.businessHours
  const pay = values.payment
  const rate = typeof pay.depositRate === 'number' ? Math.round(pay.depositRate * 100) : 30
  return {
    hours: `${bh.opensAt || DEFAULT_HOURS.opensAt}-${bh.closesAt || DEFAULT_HOURS.closesAt}`,
    deposit: String(rate),
    tipsBrief: values.policies['booking.tips_brief'] ?? '',
    tipsFull: values.policies['booking.tips'] ?? '',
  }
}

/** 表单 + 已有值 → 提交给后端的三块（已有字段全都带上，半更新才不会冲掉排期规则） */
function toPayload(values: RulesValues, form: RulesForm): Settings {
  const opensAt = form.hours.trim().slice(0, 5)
  const closesAt = form.hours.trim().slice(6, 11)
  return {
    businessHours: { ...DEFAULT_HOURS, ...values.businessHours, opensAt, closesAt },
    payment: {
      depositRate: Number(form.deposit) / 100,
      minDepositCents: values.payment.minDepositCents ?? 5000,
      onlineEnabled: values.payment.onlineEnabled ?? true,
    },
    policies: {
      ...values.policies,
      'booking.tips_brief': form.tipsBrief,
      'booking.tips': form.tipsFull,
    },
  }
}

export default function BusinessRules() {
  const [form, setForm] = useState<RulesForm>({ hours: DEFAULT_HOURS.opensAt + '-' + DEFAULT_HOURS.closesAt, deposit: '30', tipsBrief: '', tipsFull: '' })
  const [values, setValues] = useState<RulesValues | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const base = await api.adminSettings()
      // 有草稿就先看草稿，不然刚改完看不出变化，人会以为没保存
      const draftState = await api.adminContentDraft().catch(() => null)
      const draft = (draftState?.draft as { settings?: Partial<Settings> } | null | undefined)?.settings ?? null
      const next = mergeValues(base, draft)
      setValues(next)
      setForm(toForm(next))
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const setField = (patch: Partial<RulesForm>) => {
    setForm((prev) => ({ ...prev, ...patch }))
    setSaved('')
  }

  const save = async () => {
    if (!values) return
    const hours = form.hours.trim()
    if (!HOURS_RE.test(hours)) {
      setError('营业时间写成 HH:MM-HH:MM，例如 10:00-19:00')
      return
    }
    const opensAt = hours.slice(0, 5)
    const closesAt = hours.slice(6, 11)
    if (closesAt <= opensAt) {
      setError('打烊时间要晚于开门时间')
      return
    }
    const rate = Number(form.deposit)
    if (!Number.isInteger(rate) || rate < 0 || rate > 100) {
      setError('定金比例填 0-100 之间的整数（30 = 先付 30%）')
      return
    }
    setBusy(true)
    setError('')
    setSaved('')
    try {
      const payload = toPayload(values, { ...form, hours })
      await api.saveSettings(payload)
      const next = mergeValues(payload, null)
      setValues(next)
      setForm(toForm(next))
      setSaved(
        isContentDraftMode()
          ? '已存入草稿 —— 点右边「发布草稿」才对客户生效'
          : '已保存，客户看到的营业信息已更新',
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <div className="card-head">
        <div>
          <div className="card-title" style={{ marginBottom: 2 }}>
            营业与规则
          </div>
          <p className="field-hint" style={{ margin: 0 }}>
            营业时间决定客户能约到几点；定金比例是下单时先付的百分比；预约须知两段——摘要进预约页，全文进须知页。
          </p>
        </div>
        <div className="toolbar">
          <Button disabled={loading || busy} onClick={() => void load()}>
            重新读取
          </Button>
        </div>
      </div>

      {loading || !values ? (
        <div className="empty-hint">正在加载…</div>
      ) : (
        <>
          <div className="form-grid">
            <label>
              <span>营业时间</span>
              <input
                className="input"
                value={form.hours}
                maxLength={11}
                placeholder="10:00-19:00"
                onChange={(e) => setField({ hours: e.target.value })}
              />
            </label>
            <label>
              <span>定金比例（%）</span>
              <input
                className="input"
                type="number"
                min={0}
                max={100}
                step={1}
                value={form.deposit}
                onChange={(e) => setField({ deposit: e.target.value })}
              />
            </label>
          </div>

          <label className="field-block" style={{ marginTop: 14 }}>
            <span>预约须知 · 摘要（预约页 4 条，一行一条）</span>
            <textarea
              rows={5}
              maxLength={4000}
              value={form.tipsBrief}
              onChange={(e) => setField({ tipsBrief: e.target.value })}
            />
          </label>

          <label className="field-block" style={{ marginTop: 14 }}>
            <span>预约须知 · 全文（须知页；【一、xxx】开头的行会渲染成小标题）</span>
            <textarea
              rows={14}
              maxLength={4000}
              value={form.tipsFull}
              onChange={(e) => setField({ tipsFull: e.target.value })}
            />
          </label>

          <div className="row" style={{ marginTop: 12, gap: 10, alignItems: 'center' }}>
            <Button variant="primary" loading={busy} onClick={() => void save()}>
              保存营业与规则
            </Button>
            <span className="field-hint" style={{ margin: 0 }}>
              存在设置表里，不用重新发版。
            </span>
          </div>

          {error ? (
            <p className="error-text" style={{ margin: '10px 0 0' }}>
              {error}
            </p>
          ) : null}
          {saved ? (
            <p className="ok-text" style={{ margin: '10px 0 0' }}>
              {saved}
            </p>
          ) : null}
        </>
      )}
    </Card>
  )
}
