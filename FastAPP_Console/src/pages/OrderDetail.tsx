import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  api,
  ApiError,
  type AdminAction,
  type AdminEquipment,
  type OrderFile,
  type OrderFull,
  type OrderStage,
  type PlanEquipment,
} from '../api'
import { Badge, Button, Empty, Field, STATUS_META, yuan } from '../ui'
import { addDays, deadlineMeta, fmtMd, overdueDays, todayLocal } from '../deadline'
import { compressImage, compressSummary, shortBytes, type CompressResult } from '../lib/image'
import { useVisiblePoll } from '../lib/useVisiblePoll'

/**
 * 订单详情：一屏一组「小组件」，全站同一套卡片语言。
 *
 * 为什么拆组件而不是分 tab：
 * 交付这件事本来就是几件并列的事（流程 / 文件 / 沟通 / 客户 / 金额 / 拷贝目录），
 * 塞进 tab 就等于强迫人来回切。每个组件自己解决一件事，出错时也一眼看得出是哪一块。
 */

const STAGE_LABEL: Record<OrderStage, string> = {
  brief: '需求',
  prepare: '准备',
  shoot: '拍摄',
  retouch: '修图',
  deliver: '交付',
  after: '售后',
}

/** 八步流程：与后端 FLOW_STEPS 一致 */
const FLOW: { key: string; label: string }[] = [
  { key: 'pending_deposit', label: '定金' },
  { key: 'waiting_shoot', label: '已定档' },
  { key: 'copying', label: '待拷贝' },
  { key: 'copied', label: '拷贝完成' },
  { key: 'selecting', label: '选图' },
  { key: 'retouch_review', label: '试修' },
  { key: 'pending_balance', label: '尾款' },
  { key: 'delivered', label: '已交付' },
]

/**
 * 服务器上只放三类东西（原图不上云，留在摄影电脑）：
 *   待选 preview —— 客户选图时看的那批，带水印
 *   选图结果     —— 不是文件，落在 order_selections 里
 *   试修 final   —— 修好的成片，也是最终交付物
 */
/** 计划文件里哪些能直接当缩略图（手机拍的参考图 / 截图） */
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp|heic)(\?|$)/i

const FILE_SECTIONS: { kind: 'preview' | 'final'; label: string; hint: string }[] = [
  {
    kind: 'preview',
    label: '待选',
    hint: '开放选图前传到这儿，客户在手机上看到的就是这一批（满屏水印、不能保存）',
  },
  {
    kind: 'final',
    label: '试修 / 成品',
    hint: '修好的成片，客户确认后就是交付物；完单时连交付说明一起打包导出',
  },
]

function Widget({
  title,
  hint,
  right,
  children,
  className = '',
}: {
  title: string
  hint?: string
  right?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={`widget ${className}`}>
      <header className="widget-h">
        <div>
          <h3>{title}</h3>
          {hint ? <p>{hint}</p> : null}
        </div>
        {right ? <div className="widget-h-r">{right}</div> : null}
      </header>
      <div className="widget-b">{children}</div>
    </section>
  )
}

type CardInfo = { letter: string; dcim: string; files: number; bytes: number }

/** Tauri 外壳里的全局对象（withGlobalTauri 打开后才有） */
function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const w = window as unknown as { __TAURI__?: { core?: { invoke?: (c: string, a?: Record<string, unknown>) => Promise<T> } } }
  const fn = w.__TAURI__?.core?.invoke
  if (!fn) return Promise.reject(new Error('NO_TAURI'))
  return fn(cmd, args)
}

/** 订阅后端 emit 的事件（Rust 侧 copy-progress）；返回取消订阅函数 */
function tauriListen<T>(event: string, handler: (payload: T) => void): Promise<() => void> {
  const w = window as unknown as {
    __TAURI__?: {
      event?: { listen?: (e: string, cb: (msg: { payload: T }) => void) => Promise<() => void> }
    }
  }
  const fn = w.__TAURI__?.event?.listen
  if (!fn) return Promise.reject(new Error('NO_TAURI_EVENT'))
  return fn(event, (msg) => handler(msg.payload))
}

/** copy_card 推来的进度（Rust 侧口径，见 src-tauri/src/main.rs 的 emit_copy_progress） */
type CopyProgress = {
  phase: 'scan' | 'copy' | 'done' | string
  done: number
  total: number
  bytes: number
  totalBytes: number
  file: string
}

const gb = (n: number) => `${(n / 1073741824).toFixed(2)} GB`

/* ============================ 当天携带设备 ============================
 *
 * 手机端「编辑清单」和桌面端这里写的是同一份数据：
 *   PUT /api/admin/orders/:id/plan/equipment   body: { items: [{ equipmentId?, customLabel?, role, qty }] }
 * 后端按订单自己找/建 studio_plan，所以客户端不再传 planId（旧接口要 planId，已换掉）。
 *
 * 另一个坑：设备库的 id 还是 `eq-1` 这种短 id，而 plan_equipment.equipment_id 只认 26 字符 id，
 * 所以短 id 一律当成 customLabel 落库 —— 手机端已经是这个策略，两边必须一致，
 * 否则同一个设备会在两端各存一份、核对时对不上。
 */
type EqRole = PlanEquipment['role']
const EQ_ROLE_LABEL: Record<EqRole, string> = { must: '必带', optional: '选带', spare: '备用' }
const EQ_CAT_LABEL: Record<AdminEquipment['category'], string> = {
  body: '机身',
  lens: '镜头',
  light: '灯光',
  gear: '附件',
}
/** 设备库里的 id 只有库表 26 字符 id 才能直接挂 equipmentId，其余当自定义名称 */
const dbEquipmentId = (id?: string | null) => (id && id.length === 26 ? id : undefined)

type EqDraft = {
  key: string
  equipmentId?: string
  label: string
  role: EqRole
  qty: number
}

function eqDraftFromPlan(list: PlanEquipment[]): EqDraft[] {
  return list.map((e, i) => ({
    key: `seed-${i}`,
    equipmentId: dbEquipmentId(e.equipment_id),
    label: e.name || e.custom_label || '未命名设备',
    role: e.role,
    qty: Math.min(99, Math.max(1, e.qty || 1)),
  }))
}

/** 保存失败时说人话：接口没上线 / 还是旧契约 / 其它业务错误，分开说 */
function eqSaveErrorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 404) {
      return '后端还没有这个设备清单接口（PUT /plan/equipment），这次没有保存成功；等后端部署后再点一次保存。'
    }
    if (e.status === 400) {
      return `后端还没更新到新契约（${e.code ?? 'BAD_REQUEST'}）：${e.message}。可以先在手机端「编辑清单」里加，桌面等后端上线后再保存。`
    }
    return `${e.code ?? `HTTP ${e.status}`} · ${e.message}`
  }
  return e instanceof Error ? e.message : '保存失败，请重试'
}

const EQ_MAX = 40

function PlanEquipmentSheet({
  orderId,
  equipment,
  onClose,
  onSaved,
}: {
  orderId: string
  equipment: PlanEquipment[]
  onClose: () => void
  onSaved: (count: number) => void
}) {
  const [lib, setLib] = useState<AdminEquipment[] | null>(null)
  const [libErr, setLibErr] = useState('')
  const [draft, setDraft] = useState<EqDraft[]>(() => eqDraftFromPlan(equipment))
  const [custom, setCustom] = useState('')
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  const seq = useRef(0)
  const nextKey = () => {
    seq.current += 1
    return `row-${seq.current}`
  }

  useEffect(() => {
    let alive = true
    api
      .equipmentUsage()
      .then((p) => {
        if (alive) setLib(p.equipment ?? [])
      })
      .catch((e) => {
        if (!alive) return
        setLib([])
        setLibErr(e instanceof Error ? e.message : '设备库加载失败')
      })
    return () => {
      alive = false
    }
  }, [])

  /** 清单里找这条库设备：优先按 26 字符 id，短 id 的按名称 */
  function findFor(eq: AdminEquipment, equipmentId?: string): EqDraft | undefined {
    if (equipmentId) return draft.find((d) => d.equipmentId === equipmentId)
    return draft.find((d) => !d.equipmentId && d.label === eq.name)
  }

  function toggleLib(eq: AdminEquipment) {
    const equipmentId = dbEquipmentId(eq.id)
    const hit = findFor(eq, equipmentId)
    setErr('')
    if (hit) {
      setDraft((prev) => prev.filter((d) => d.key !== hit.key))
      return
    }
    if (draft.length >= EQ_MAX) {
      setErr(`最多 ${EQ_MAX} 件；清单已经满了，先去掉几件再加。`)
      return
    }
    setDraft((prev) => [
      ...prev,
      { key: nextKey(), equipmentId, label: eq.name, role: 'must', qty: 1 },
    ])
  }

  function addCustom() {
    const label = custom.trim()
    setErr('')
    if (!label) return
    if (label.length > 64) {
      setErr('自定义名称最多 64 个字')
      return
    }
    if (draft.some((d) => !d.equipmentId && d.label === label)) {
      setErr(`清单里已经有「${label}」了`)
      return
    }
    if (draft.length >= EQ_MAX) {
      setErr(`最多 ${EQ_MAX} 件；清单已经满了，先去掉几件再加。`)
      return
    }
    setDraft((prev) => [...prev, { key: nextKey(), label, role: 'must', qty: 1 }])
    setCustom('')
  }

  function bump(key: string, delta: number) {
    setDraft((prev) =>
      prev.map((d) =>
        d.key === key ? { ...d, qty: Math.min(99, Math.max(1, d.qty + delta)) } : d,
      ),
    )
  }

  function setRole(key: string, role: EqRole) {
    setDraft((prev) => prev.map((d) => (d.key === key ? { ...d, role } : d)))
  }

  async function save() {
    setErr('')
    setSaving(true)
    try {
      const items = draft.map((d) =>
        d.equipmentId
          ? { equipmentId: d.equipmentId, role: d.role, qty: d.qty }
          : { customLabel: d.label, role: d.role, qty: d.qty },
      )
      await api.setPlanEquipment(orderId, items)
      onSaved(items.length)
    } catch (e) {
      setErr(eqSaveErrorText(e))
    } finally {
      setSaving(false)
    }
  }

  // 库里的每一件（勾选即加入清单；已加入的直接在这里改件数与角色）
  const libRows = (lib ?? []).map((eq) => ({ eq, equipmentId: dbEquipmentId(eq.id) }))
  // 清单里有、库里没有的：手写设备，或库设备被删了 —— 也要能减件数和移除
  const extraRows = draft.filter(
    (d) => !(lib ?? []).some((eq) => {
      const equipmentId = dbEquipmentId(eq.id)
      return equipmentId ? d.equipmentId === equipmentId : !d.equipmentId && d.label === eq.name
    }),
  )

  return (
    <>
      <div className="dev-sheet-mask" onClick={onClose} />
      <aside className="dev-sheet" role="dialog" aria-modal="true" aria-label="当天携带设备">
        <div className="dev-sheet-head">
          <div>
            <b>当天携带设备</b>
            <p className="muted-sm" style={{ margin: '4px 0 0' }}>
              勾选设备、改件数（− N ＋）和「必带 / 选带 / 备用」；清单外的也能手写。保存后手机端「设备核对」看到的是同一份。
            </p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>

        <div className="stack">
          <p className="field-label" style={{ margin: 0 }}>
            已选 {draft.length} 件
            {draft.length ? ` · ${draft.filter((d) => d.role === 'must').length} 件必带` : ''}
          </p>

          {lib === null ? (
            <p className="muted-sm">加载设备库…</p>
          ) : (
            <ul className="plan-eq-list">
              {libRows.map(({ eq, equipmentId }) => {
                const hit = findFor(eq, equipmentId)
                return (
                  <li key={eq.id} className={hit ? 'plan-eq-row is-on' : 'plan-eq-row'}>
                    <input
                      type="checkbox"
                      className="ui-check-input"
                      checked={!!hit}
                      onChange={() => toggleLib(eq)}
                      aria-label={`${eq.name} 要带`}
                    />
                    <div className="plan-eq-main">
                      <div className="plan-eq-name">{eq.name}</div>
                      <div className="plan-eq-sub">
                        {EQ_CAT_LABEL[eq.category] ?? eq.category}
                        {eq.brand ? ` · ${eq.brand}` : ''}
                        {eq.status === 'repairing' ? ' · 维修中' : ''}
                      </div>
                    </div>
                    <div className="plan-eq-stepper">
                      <button
                        type="button"
                        onClick={() => hit && bump(hit.key, -1)}
                        disabled={!hit || hit.qty <= 1}
                        aria-label={`${eq.name} 少带一件`}
                      >
                        −
                      </button>
                      <span className="plan-eq-qty">{hit ? hit.qty : 1}</span>
                      <button
                        type="button"
                        onClick={() => hit && bump(hit.key, 1)}
                        disabled={!hit || hit.qty >= 99}
                        aria-label={`${eq.name} 多带一件`}
                      >
                        ＋
                      </button>
                    </div>
                    <select
                      className="plan-eq-role"
                      value={hit ? hit.role : 'must'}
                      disabled={!hit}
                      onChange={(e) => hit && setRole(hit.key, e.target.value as EqRole)}
                      aria-label={`${eq.name} 必带 / 选带 / 备用`}
                    >
                      <option value="must">必带</option>
                      <option value="optional">选带</option>
                      <option value="spare">备用</option>
                    </select>
                  </li>
                )
              })}

              {extraRows.map((d) => (
                <li key={d.key} className="plan-eq-row is-on">
                  <input
                    type="checkbox"
                    className="ui-check-input"
                    checked
                    onChange={() => setDraft((prev) => prev.filter((x) => x.key !== d.key))}
                    aria-label={`${d.label} 要带`}
                  />
                  <div className="plan-eq-main">
                    <div className="plan-eq-name">{d.label}</div>
                    <div className="plan-eq-sub">手写 / 库外设备</div>
                  </div>
                  <div className="plan-eq-stepper">
                    <button
                      type="button"
                      onClick={() => bump(d.key, -1)}
                      disabled={d.qty <= 1}
                      aria-label={`${d.label} 少带一件`}
                    >
                      −
                    </button>
                    <span className="plan-eq-qty">{d.qty}</span>
                    <button
                      type="button"
                      onClick={() => bump(d.key, 1)}
                      disabled={d.qty >= 99}
                      aria-label={`${d.label} 多带一件`}
                    >
                      ＋
                    </button>
                  </div>
                  <select
                    className="plan-eq-role"
                    value={d.role}
                    onChange={(e) => setRole(d.key, e.target.value as EqRole)}
                    aria-label={`${d.label} 必带 / 选带 / 备用`}
                  >
                    <option value="must">必带</option>
                    <option value="optional">选带</option>
                    <option value="spare">备用</option>
                  </select>
                </li>
              ))}
            </ul>
          )}

          {libErr ? (
            <p className="warn-text">
              设备库没加载出来（{libErr}）——不影响手写和保存已选清单。
            </p>
          ) : null}

          <div>
            <p className="field-label" style={{ margin: '0 0 6px' }}>
              手写清单外设备
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                value={custom}
                maxLength={64}
                placeholder="如：反光板 / 客户的胶卷机"
                onChange={(e) => setCustom(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addCustom()
                  }
                }}
              />
              <Button onClick={addCustom} disabled={!custom.trim()}>
                加入
              </Button>
            </div>
          </div>

          {err ? <p className="error-text">{err}</p> : null}
        </div>

        <div className="dev-sheet-foot">
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" disabled={saving} onClick={() => void save()}>
            {saving ? '保存中…' : `保存清单（${draft.length} 件）`}
          </Button>
        </div>
      </aside>
    </>
  )
}

/**
 * 完单弹窗：客户取件方式二选一。
 *
 * 真机问题（2026-12-06）：以前 final 上传就自动把第一个文件写成 orders.download_url，
 * 完单时商家没机会选，客户拿到的链接来源不明。现在不选就不给完单：
 *   - 用已上传终稿做取件包（多个文件服务端打成 zip，给客户一个下载链接）
 *   - 填外部网盘链接
 */
function FinalizeDialog({
  orderNo,
  finalFiles,
  onClose,
  onSubmit,
}: {
  orderNo: string
  finalFiles: OrderFile[]
  onClose: () => void
  onSubmit: (body: { downloadUrl?: string; finalFileIds?: string[] }) => Promise<void>
}) {
  const [mode, setMode] = useState<'package' | 'external'>('package')
  const [picked, setPicked] = useState('all')
  const [url, setUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  const submit = async () => {
    setErr('')
    if (mode === 'external' && !url.trim()) {
      setErr('填一个客户能打开的网盘链接，再点「确认完单」。')
      return
    }
    setSaving(true)
    try {
      if (mode === 'external') await onSubmit({ downloadUrl: url.trim() })
      else if (picked === 'all') await onSubmit({ finalFileIds: finalFiles.map((f) => f.id) })
      else await onSubmit({ finalFileIds: [picked] })
    } catch (e) {
      setErr(e instanceof Error ? e.message : '完单失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className="fin-mask" onClick={saving ? undefined : onClose} />
      <div className="fin-modal" role="dialog" aria-modal="true" aria-label="确认客户取件方式">
        <div className="fin-head">
          <h2>确认客户取件方式</h2>
          <p className="muted-sm">
            订单 {orderNo} 完单后状态锁定为已交付，服务器上的过程沟通记录会清空（取件地址与文件保留）。
          </p>
        </div>

        <button type="button" className={mode === 'package' ? 'fin-option on' : 'fin-option'} onClick={() => setMode('package')}>
          <strong>用已上传的终稿做取件包</strong>
          <span className="muted-sm">客户点开就是一个下载链接；选了多个文件会打成一个 zip。</span>
        </button>
        {mode === 'package' ? (
          <div className="fin-body">
            {finalFiles.length === 0 ? (
              <p className="error-text">这一单还没有终稿：先在上面的「文件」里上传，或改用外部网盘链接。</p>
            ) : (
              <Field label="取件文件">
                <select value={picked} onChange={(e) => setPicked(e.target.value)}>
                  <option value="all">全部打包（{finalFiles.length} 个终稿）</option>
                  {finalFiles.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>
        ) : null}

        <button type="button" className={mode === 'external' ? 'fin-option on' : 'fin-option'} onClick={() => setMode('external')}>
          <strong>填外部网盘链接</strong>
          <span className="muted-sm">百度网盘 / 阿里云盘等；客户点开直接跳到你的分享页。</span>
        </button>
        {mode === 'external' ? (
          <div className="fin-body">
            <Field label="取件链接">
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://pan.baidu.com/s/..."
                autoFocus
              />
            </Field>
          </div>
        ) : null}

        {err ? <div className="alert">{err}</div> : null}

        <div className="fin-foot">
          <Button onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button
            variant="primary"
            disabled={saving || (mode === 'package' && finalFiles.length === 0)}
            onClick={() => void submit()}
          >
            {saving ? '提交中…' : '确认完单'}
          </Button>
        </div>
      </div>
    </>
  )
}

export default function OrderDetail() {
  const { id = '' } = useParams()
  const [data, setData] = useState<OrderFull | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [talk, setTalk] = useState('')
  const [stage, setStage] = useState<OrderStage>('retouch')
  const [folder, setFolder] = useState('')
  const [planNote, setPlanNote] = useState('')
  // 交期：确认 / 改期
  const [promiseEdit, setPromiseEdit] = useState(false)
  const [pSelect, setPSelect] = useState('')
  const [pDeliver, setPDeliver] = useState('')

  const finalRef = useRef<HTMLInputElement>(null)
  const previewRef = useRef<HTMLInputElement>(null)
  const planRef = useRef<HTMLInputElement>(null)
  const retouchRef = useRef<HTMLInputElement>(null)
  const [folderDraft, setFolderDraft] = useState('')
  const [cards, setCards] = useState<CardInfo[]>([])
  const [card, setCard] = useState<CardInfo | null>(null)
  const [scanned, setScanned] = useState(false)
  const inDesktop = typeof window !== 'undefined' && !!(window as unknown as { __TAURI__?: unknown }).__TAURI__
  const [progress, setProgress] = useState('')
  // 复制期间的状态：copying 用来禁用重复点击（以前「转圈假死」还能再点一次），
  // copyProg 来自 Rust 的 copy-progress 事件，画真进度条而不是一句"复制中…"。
  const [copying, setCopying] = useState(false)
  const [copyProg, setCopyProg] = useState<CopyProgress | null>(null)
  // 当天携带设备的编辑抽屉（与手机端同一份数据）
  const [eqOpen, setEqOpen] = useState(false)
  // 完单弹窗：取件方式二选一，不选不给完单
  const [finalizeOpen, setFinalizeOpen] = useState(false)

  useEffect(() => {
    if (!inDesktop) return
    let alive = true
    let unlisten: (() => void) | undefined
    void tauriListen<CopyProgress>('copy-progress', (p) => setCopyProg(p))
      .then((un) => {
        if (alive) unlisten = un
        else un()
      })
      .catch(() => {
        /* 浏览器里没有 __TAURI__.event，忽略 */
      })
    return () => {
      alive = false
      unlisten?.()
    }
  }, [inDesktop])

  /** 扫描插着的存储卡：只有桌面版能读盘，浏览器里给明确提示 */
  const scanCards = async () => {
    setScanned(false)
    try {
      const list = await tauriInvoke<[string, string, number, number][]>('list_cards')
      const mapped: CardInfo[] = list.map(([letter, dcim, files, bytes]) => ({ letter, dcim, files, bytes }))
      setCards(mapped)
      if (mapped.length === 1) pickCard(mapped[0])
    } catch (err) {
      setMsg(err instanceof Error && err.message === 'NO_TAURI' ? '读卡要在桌面版（.exe）里操作' : `扫描失败：${String(err)}`)
    } finally {
      setScanned(true)
    }
  }

  /** 选中一张卡：带出盘符，并按日期猜一个目标目录 */
  const pickCard = (c: CardInfo) => {
    setCard(c)
    if (!folderDraft.trim()) {
      const now = new Date()
      const y = now.getFullYear()
      const m = `${now.getMonth() + 1}`.padStart(2, '0')
      const d = `${now.getDate()}`.padStart(2, '0')
      const who = data?.customer?.nickname ?? '未命名'
      const where = (data?.order.locationDetail ?? '未填地点').replace(/[\\/:*?"<>|]/g, '')
      setFolderDraft(`D:\\${y}\\${y}${m}${d}_${where}_${who}`)
    }
  }

  /** 预检或真复制：目标一律是 <根目录>\\原图 */
  const tryCopy = async (dryRun: boolean) => {
    if (!card || copying) return
    setCopying(true)
    setCopyProg({ phase: 'scan', done: 0, total: 0, bytes: 0, totalBytes: 0, file: '' })
    const target = `${folderDraft.trim()}\\原图`
    setProgress(dryRun ? '预检中…' : '复制中，别关窗口…')
    try {
      const done = await tauriInvoke<string>('copy_card', { src: card.dcim, dest: target, dryRun })
      setProgress(done)
      if (!dryRun && done.startsWith('完成')) setMsg('复制完成，确认无误后再点「确认已拷贝」')
    } catch (err) {
      setProgress(String(err instanceof Error ? err.message : err))
    } finally {
      setCopying(false)
    }
  }

  async function load() {
    try {
      const d = await api.orderFull(id)
      setData(d)
      setFolder(d.order.copyFolder ?? '')
      setPlanNote(d.plans.find((p) => p.kind === 'studio_plan')?.note ?? '')
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '加载失败')
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  // 自动刷新：15s 一次，切回前台/窗口聚焦立即拉；切到后台停。
  // 只更新展示数据——不覆盖商家正在填的计划备注/交期表单，也不在操作进行中抢状态。
  // 真机问题（2026-12-06）：两个窗口并排时 A 改状态，B 必须自己变，不能"点刷新才更新"。
  useVisiblePoll(
    async () => {
      if (busy || eqOpen || finalizeOpen || promiseEdit) return
      try {
        const d = await api.orderFull(id)
        setData((prev) => (prev && JSON.stringify(prev) === JSON.stringify(d) ? prev : d))
      } catch {
        // 轮询失败静默：用户主动操作时load()会报错
      }
    },
    15_000,
    !!id,
  )

  const o = data?.order
  const status = o?.status ?? 'pending_deposit'
  // 计划是"拍之前"的东西：一旦点过"已拍完"（copying 及之后），计划就该冻结，
  // 否则会出现"照片都拷完了还在改今天要带什么灯"这种无意义且会误导操作记录的动作。
  const planLocked = !['pending_deposit', 'waiting_shoot'].includes(status)
  const paidEnough = (o?.paidAmount ?? 0) >= (o?.totalAmount ?? 0)
  // 每个阶段看的东西不一样：不要用一套卡片从头摆到尾。
  // 计划/拷贝是这两个阶段的"正事"，占满主窗口；其余阶段用右栏放辅助信息
  const wideStage = ['waiting_shoot', 'copying', 'copied', 'retouch_review'].includes(status)
  const vis = {
    // 交付结算只在收尾款与已交付时占主列；试修阶段看的是图，不是钱
    settle: ['pending_balance', 'delivered'].includes(status),
    files: status === 'selecting',
    retouch: status === 'retouch_review',
    // 拷贝完成后选图入口自动打开，拷贝作业卡继续留在页面上显示「已自动开放选图」
    copy: ['copying', 'copied', 'selecting'].includes(status),
    plan: ['pending_deposit', 'waiting_shoot'].includes(status),
  }
  const stepIndex = Math.max(0, FLOW.findIndex((f) => f.key === status))
  const finalFiles = useMemo(() => (data?.files ?? []).filter((f) => f.kind === 'final'), [data])
  // 取件包本身也会以 final 行记录在案（note 打标记），完单选文件时不能再把它包进去
  const pickFiles = useMemo(() => finalFiles.filter((f) => f.note !== 'delivery-package'), [finalFiles])
  // 复制进度（来源 copy-progress 事件）：百分比按字节算，避免大小文件不等权导致"卡在 99%"
  const copyPct = copyProg && copyProg.totalBytes > 0 ? Math.min(100, Math.round((copyProg.bytes / copyProg.totalBytes) * 100)) : 0
  const copyPhaseLabel = !copyProg
    ? '准备中…'
    : copyProg.phase === 'scan'
      ? '正在清点文件…'
      : copyProg.phase === 'done'
        ? '收尾校验…'
        : `正在复制 ${copyProg.done}/${copyProg.total}`

  /** 打开交期编辑：没有现成日期就按「拍摄日 + 默认 5/15 天」预填，省得手算 */
  function openPromise() {
    const base = o?.scheduledDate ?? todayLocal()
    setPSelect(o?.selectDeadline ?? addDays(base, 5))
    setPDeliver(o?.deliverDeadline ?? addDays(base, 15))
    setPromiseEdit(true)
  }

  /** 保存交期：日期有变化后端会清空客户确认，这里顺手提示一句 */
  async function savePromise(dates?: { selectDeadline: string; deliverDeadline: string }) {
    const payload = dates ?? (pSelect && pDeliver ? { selectDeadline: pSelect, deliverDeadline: pDeliver } : null)
    if (!payload) return
    setBusy(true)
    try {
      await api.promiseOrder(id, payload)
      await load()
      setPromiseEdit(false)
      setMsg('交期已保存；日期有变化会请客户重新确认')
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '保存交期失败')
    } finally {
      setBusy(false)
    }
  }

  async function run(action: AdminAction, payload: Record<string, unknown> = {}) {
    setBusy(true)
    try {
      await api.orderAction(id, action, payload)
      await load()
      setMsg('')
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  /**
   * 逐张「本机压缩 → 上传 → 记 order_files」。一张一张来：NAS 是小机器，几十张并发容易把它顶住。
   * 只压图片；PDF / zip 原样传。压缩失败会回退原图，不让用户因为压缩而传不上去。
   */
  async function uploadFiles(kind: 'preview' | 'final' | 'plan', files: File[]) {
    const urls: string[] = []
    const compressed: CompressResult[] = []
    for (const file of files) {
      const c = await compressImage(file)
      if (c.compressed) compressed.push(c)
      try {
        const url = await api.uploadFile(c.file, 'delivery')
        await api.addOrderFile(id, { kind, name: c.file.name, url, size: c.file.size })
        urls.push(url)
      } catch (e) {
        return {
          urls,
          compressed,
          failed: `${file.name} 上传失败：${e instanceof Error ? e.message : '未知错误'}${urls.length ? `（已成功 ${urls.length} 张）` : ''}`,
        }
      }
    }
    return { urls, compressed, failed: null as string | null }
  }

  /** 压缩汇总文案：已压缩 8.4MB → 480KB */
  function compressNote(list: CompressResult[]): string {
    const s = compressSummary(list)
    return s.count ? ` · 本机压缩 ${shortBytes(s.before)} → ${shortBytes(s.after)}` : ''
  }

  /** 多选上传（待选图 / 试修成品图共用） */
  async function uploadMany(kind: 'preview' | 'final', files: File[]) {
    setBusy(true)
    try {
      const r = await uploadFiles(kind, files)
      await load()
      if (r.failed) {
        setMsg(r.failed)
        return
      }
      setMsg(`${r.urls.length} 张已上传${compressNote(r.compressed)}`)
    } finally {
      setBusy(false)
    }
  }

  /** 拍摄计划加文件：多选图片 / PDF，kind='plan'；图片同样本机压缩 */
  async function uploadPlanFiles(files: File[]) {
    setBusy(true)
    try {
      const r = await uploadFiles('plan', files)
      await load()
      if (r.failed) {
        setMsg(r.failed)
        return
      }
      setMsg(`已添加 ${r.urls.length} 个文件${compressNote(r.compressed)}`)
    } finally {
      setBusy(false)
    }
  }

  /**
   * 上传试修图并通知客户：一次动作完成「压缩上传 + 推进 retouch_review + 写日志」。
   * 用户反馈（2026-12-06）：选图和上传试修是两步，容易被弄混；这里只留一个动作。
   */
  async function uploadRetouch(files: File[]) {
    setBusy(true)
    try {
      const r = await uploadFiles('final', files)
      if (r.failed) {
        await load()
        setMsg(r.failed)
        return
      }
      const urls = [...finalFiles.map((f) => f.url).filter(Boolean), ...r.urls]
      if (!urls.length) {
        setMsg('这批图没有拿到可用的地址，请重试')
        return
      }
      await api.orderAction(id, 'upload_retouch', { images: urls })
      await load()
      setMsg(`试修图已上传，已通知客户确认${compressNote(r.compressed)}`)
    } catch (e) {
      await load()
      setMsg(e instanceof Error ? e.message : '上传试修图失败')
    } finally {
      setBusy(false)
    }
  }

  async function removeFile(file: OrderFile) {
    setBusy(true)
    try {
      await api.removeOrderFile(id, file.id)
      await load()
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '删除失败')
    } finally {
      setBusy(false)
    }
  }

  async function sendTalk() {
    if (!talk.trim()) return
    setBusy(true)
    try {
      await api.addOrderMessage(id, { stage, sender: 'studio', body: talk.trim() })
      setTalk('')
      await load()
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '发送失败')
    } finally {
      setBusy(false)
    }
  }

  async function doExport() {
    setBusy(true)
    try {
      const blob = await api.exportOrder(id)
      const name = `${o?.orderNo ?? id}-交付包.zip`
      // 桌面端（Tauri / WebView2）不会把 a[download] 落到磁盘，点了等于没反应。
      // 走 Rust 命令直接把字节写进「下载」文件夹，并把真实路径回显给用户。
      const bytes = new Uint8Array(await blob.arrayBuffer())
      if (inDesktop) {
        const saved = await tauriInvoke<string>('save_export', { name, bytes: Array.from(bytes) })
        setMsg(`已导出：${saved}`)
        return
      }
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '导出失败')
    } finally {
      setBusy(false)
    }
  }

  /** 完单：先弹窗让商家选客户取件方式（终稿打包 / 外部网盘链接），不选不给完单 */
  async function submitFinalize(body: { downloadUrl?: string; finalFileIds?: string[] }) {
    setBusy(true)
    try {
      await api.finalizeOrder(id, body)
      setFinalizeOpen(false)
      await load()
      setMsg('已完单，客户取件链接已按你选择的方式写好。')
    } finally {
      setBusy(false)
    }
  }

  if (!o) {
    return (
      <div className="page">
        <Link to="/orders" className="muted-sm">
          ← 回订单列表
        </Link>
        <div style={{ marginTop: 12 }}>{msg || '加载中…'}</div>
      </div>
    )
  }

  const meta = STATUS_META[status]
  const dlMeta = deadlineMeta(o.deadlineState)
  const dlLate = overdueDays(o)
  /** DATETIME 字符串直接截到分钟，不经过 Date（避免时区把日期挪一天） */
  const fmtWhen = (v: string) => v.slice(0, 16).replace('T', ' ')
  const paid = o.paidAmount
  const due = o.totalAmount - o.paidAmount

  /** 交期只占一次位置：定金阶段是主列顶部的一张卡（要确认/改期） */
  /** 1.5 交期：说好的日子，系统盯住 —— 客户确认前 / 超期 / 申请改期都在这里看（仅定金阶段占主列） */
  const deadlineCard = (
    <Widget
            title="交期"
            hint="下单时按「套系值 ?? 工作室默认」自动算好；确认后客户在小程序点「确认接受」，改期会清空客户确认。"
            right={<Badge tone={dlMeta.tone}>{dlMeta.label}</Badge>}
          >
            <div className="deadline-row">
              <span>
                选图截止 <b>{fmtMd(o.selectDeadline)}</b>
              </span>
              <span>
                交付截止 <b>{fmtMd(o.deliverDeadline)}</b>
              </span>
              {dlLate > 0 ? <span className="deadline-late">已超期 {dlLate} 天</span> : null}
              {o.acceptedAt ? (
                <span>客户已于 {fmtWhen(o.acceptedAt)} 确认接受</span>
              ) : o.promisedAt ? (
                <span>已承诺，等客户在小程序确认</span>
              ) : null}
            </div>

            {o.promiseChangeAt ? (
              <div className="alert warn" style={{ marginTop: 10 }}>
                客户在 {fmtWhen(o.promiseChangeAt)} 申请改期，请重新确认交期后等客户再确认。
              </div>
            ) : null}

            {promiseEdit ? (
              <div className="deadline-edit">
                <Field layout="inline" label="选图截止">
                  <input className="input" type="date" value={pSelect} onChange={(e) => setPSelect(e.target.value)} disabled={busy} />
                </Field>
                <Field layout="inline" label="交付截止">
                  <input className="input" type="date" value={pDeliver} onChange={(e) => setPDeliver(e.target.value)} disabled={busy} />
                </Field>
                <Button variant="primary" size="md" disabled={busy || !pSelect || !pDeliver} onClick={() => void savePromise()}>
                  保存交期
                </Button>
                <Button size="md" disabled={busy} onClick={() => setPromiseEdit(false)}>
                  取消
                </Button>
              </div>
            ) : (
              <div className="flow-actions">
                <Button
                  variant="primary"
                  disabled={busy || status === 'cancelled'}
                  onClick={() => {
                    if (o.selectDeadline && o.deliverDeadline) {
                      void savePromise({ selectDeadline: o.selectDeadline, deliverDeadline: o.deliverDeadline })
                    } else {
                      openPromise()
                    }
                  }}
                >
                  {o.promisedAt ? '重新确认交期' : '确认交期'}
                </Button>
                <Button disabled={busy || status === 'cancelled'} onClick={() => openPromise()}>
                  改期
                </Button>
              </div>
            )}
          </Widget>
  )

  /** 其余阶段交期退居右栏：一行看截止日，真要改再点「改期」 */
  const deadlineAside = (
    <Widget title="交期" right={<Badge tone={dlMeta.tone}>{dlMeta.label}</Badge>}>
      <div className="deadline-row">
        <span>
          选图截止 <b>{fmtMd(o.selectDeadline)}</b>
        </span>
        <span>
          交付截止 <b>{fmtMd(o.deliverDeadline)}</b>
        </span>
        {dlLate > 0 ? <span className="deadline-late">已超期 {dlLate} 天</span> : null}
      </div>
      {status !== 'cancelled' ? (
        <div className="flow-actions">
          <Button size="md" disabled={busy} onClick={() => openPromise()}>
            改期
          </Button>
        </div>
      ) : null}
    </Widget>
  )

  return (
    <div className="detail-page">
      <div className="detail-head">
        <div>
          <Link to="/orders" className="muted-sm">
            ← 订单管理
          </Link>
          <h1>
            {o.orderNo}
            <Badge tone={meta.tone}>{meta.label}</Badge>
          </h1>
          <p className="muted-sm">
            {o.contactName} · {o.packageName} · {o.scheduledDate} {o.slotStart}–{o.slotEnd} ·{' '}
            {o.photographer === 'qinglin' ? '青麟' : '夏七'}
          </p>
        </div>
        <div className="detail-head-actions">
          <Button onClick={() => void doExport()} disabled={busy}>
            导出打包
          </Button>
          <Button variant="primary" onClick={() => setFinalizeOpen(true)} disabled={busy || status === 'delivered'}>
            完单
          </Button>
        </div>
      </div>

      {msg ? <div className="alert">{msg}</div> : null}

      <div className={wideStage ? 'widgets widgets-wide' : 'widgets'}>
        <div className="widgets-main">
          {status === 'pending_deposit' ? deadlineCard : null}

          {/* 1. 流程 */}
          <Widget
            title="交付流程"
            hint="每一步只做一件事，做完点一次，状态就往前走一格"
            right={<span className="muted-sm">{paid >= o.totalAmount ? '款已清' : `待收 ${yuan(due)}`}</span>}
          >
            <ol className="flow">
              {FLOW.map((f, i) => (
                <li
                  key={f.key}
                  className={
                    status === 'cancelled'
                      ? 'flow-step'
                      : i < stepIndex
                        ? 'flow-step done'
                        : i === stepIndex
                          ? 'flow-step now'
                          : 'flow-step'
                  }
                >
                  <i>{i + 1}</i>
                  <span>{f.label}</span>
                </li>
              ))}
            </ol>

            <div className="flow-actions">
              {status === 'pending_deposit' ? (
                <Button variant="primary" disabled={busy} onClick={() => void run('confirm_offline_payment', { stage: 'deposit' })}>
                  收到定金 → 定档
                </Button>
              ) : null}

              {status === 'waiting_shoot' ? (
                /**
                 * 「拍摄完成 → 待拷贝」只能由现场拍摄的人在手机端确认（2026-12-06 用户要求）：
                 * 桌面端不再提供按钮，后端也对非移动来源返回 403 MOBILE_ONLY。
                 * 补录历史单走后端 admin + force，不在界面上开口子。
                 */
                <span className="muted-sm">
                  拍摄完成请在<b>手机端</b>确认（现场拍照的人点）——工作台不再代点，避免人还在现场、电脑先把单子推到待拷贝。
                </span>
              ) : null}

              {status === 'copying' ? (
                <>
                  <input
                    className="input"
                    placeholder="摄影电脑上的拷贝目录，例如 D:\\2026\\1201-林同学"
                    value={folder}
                    onChange={(e) => setFolder(e.target.value)}
                  />
                  <Button variant="primary" disabled={busy || !folder.trim()} onClick={() => void run('copy_done', { folder })}>
                    绑定文件夹，标记拷贝完成
                  </Button>
                </>
              ) : null}

              {status === 'copied' ? (
                <>
                  <span className="muted-sm">选图入口已关闭 · 客户暂不可选</span>
                  <Button disabled={busy} onClick={() => void run('open_select')}>
                    重新开放选图
                  </Button>
                  <Button disabled={busy} onClick={() => retouchRef.current?.click()}>
                    跳过选图，直接上传试修
                  </Button>
                </>
              ) : null}

              {status === 'selecting' ? (
                <>
                  <span className="muted-sm good">已自动开放选图 · 待客户选片</span>
                  <Button variant="primary" disabled={busy} onClick={() => retouchRef.current?.click()}>
                    上传试修图并通知客户
                  </Button>
                </>
              ) : null}

              {status === 'retouch_review' ? (
                <>
                  <span className="muted-sm good">试修图已上传并通知客户 · 等客户点「确认收图」</span>
                  <Button disabled={busy} onClick={() => retouchRef.current?.click()}>
                    重新上传试修图并通知
                  </Button>
                  <Button variant="primary" disabled={busy} onClick={() => void run('confirm_offline_payment', { stage: 'balance' })}>
                    线下收到尾款
                  </Button>
                </>
              ) : null}

              {status === 'pending_balance' ? (
                <Button variant="primary" disabled={busy} onClick={() => setFinalizeOpen(true)}>
                  尾款已到，完单
                </Button>
              ) : null}

              {status === 'delivered' ? (
                <span className="muted-sm">已交付。沟通记录已按约定清理，只留交付地址与文件。</span>
              ) : null}

              {status === 'cancelled' ? <span className="muted-sm">订单已取消。</span> : null}
            </div>
            {/* 试修图上传入口常驻在流程卡里：选图阶段也能直接选图，一次动作完成上传+通知 */}
            <input
              id="retouch-upload"
              ref={retouchRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? [])
                if (picked.length) void uploadRetouch(picked)
                e.target.value = ''
              }}
            />
          </Widget>

          {/* 2. 交付结算：钱 → 时间 → 链接 → 本地备份 → 清单（只在交付相关阶段出现） */}
          {vis.settle ? <Widget
            title="交付结算"
            hint="这一格回答四件事：钱收齐没有、什么时候给的、客户从哪拿、你本地那份在哪"
            right={
              status === 'delivered' ? (
                <span className="badge ok">
                  已交付{o?.deliveredAt ? ` ${new Date(o.deliveredAt).toLocaleString('zh-CN', { hour12: false })}` : ''}
                </span>
              ) : (
                <span className="badge warn">还差 {yuan((o?.totalAmount ?? 0) - (o?.paidAmount ?? 0))}</span>
              )
            }
          >
            <div className="settle-grid">
              <div className="settle-cell">
                <span className="muted-sm">合同金额</span>
                <b>{yuan(o?.totalAmount ?? 0)}</b>
              </div>
              <div className="settle-cell">
                <span className="muted-sm">已收</span>
                <b className={paidEnough ? 'good' : ''}>{yuan(o?.paidAmount ?? 0)}</b>
                <span className="muted-sm">定金 {yuan(o?.depositAmount ?? 0)}</span>
              </div>
              <div className="settle-cell">
                <span className="muted-sm">待收尾款</span>
                <b>{yuan(Math.max(0, (o?.totalAmount ?? 0) - (o?.paidAmount ?? 0)))}</b>
              </div>
              <div className="settle-cell">
                <span className="muted-sm">交付内容</span>
                <b>{(data?.files ?? []).filter((f) => f.kind === 'final').length} 张</b>
                <span className="muted-sm">终稿文件数</span>
              </div>
            </div>

            <div className="settle-row">
              <span className="muted-sm">客户取件链接</span>
              {o?.downloadUrl ? (
                <span className="settle-link">
                  <a href={o.downloadUrl} target="_blank" rel="noreferrer">{o.downloadUrl}</a>
                  <Button onClick={() => void navigator.clipboard?.writeText(o.downloadUrl ?? '')}>复制</Button>
                </span>
              ) : (
                <span className="muted-sm">还没有，点右上「完单」时会填网盘链接</span>
              )}
            </div>

            <div className="settle-row">
              <span className="muted-sm">本地备份位置</span>
              {o?.copyFolder ? (
                <code className="settle-path">{o.copyFolder}</code>
              ) : (
                <span className="muted-sm">没绑定（在「拷贝完成」那一步填过才有）</span>
              )}
            </div>

            {!paidEnough && status !== 'cancelled' ? (
              <p className="hint-line">尾款没齐也能先给链接，但「完单」会拦你——这是故意的。</p>
            ) : null}
          </Widget> : null}

          {/* 3. 文件：选图阶段看全部，拷贝完成后至少要有「试修/终稿」上传入口 */}
          {vis.files || status === 'copied' || status === 'retouch_review' ? <Widget
            title="文件"
            hint="原图不上云：这里只有「待选」「选图结果」「试修」三样，原片留在你电脑上"
            className={status === 'delivered' ? 'is-hidden' : undefined}
          >
            <div className="file-grid">
              {FILE_SECTIONS.filter((sec) => (sec.kind === 'preview' ? vis.files : true)).map((sec) => {
                const list = (data?.files ?? []).filter((f) => f.kind === sec.kind)
                return (
                  <div key={sec.kind} className="file-box">
                    <div className="file-box-h">
                      <b>{sec.label}</b>
                      <span className="muted-sm">{list.length}</span>
                    </div>
                    <p className="muted-sm">{sec.hint}</p>
                    {list.length ? (
                      <ul className="file-list">
                        {list.map((f) => (
                          <li key={f.id}>
                            <a href={f.url} target="_blank" rel="noreferrer">
                              {f.name}
                            </a>
                            <button className="link-danger" disabled={busy} onClick={() => void removeFile(f)}>
                              删
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <Empty title="还没有" />
                    )}
                    <Button
                      disabled={busy}
                      onClick={() => (sec.kind === 'preview' ? previewRef.current?.click() : finalRef.current?.click())}
                    >
                      上传
                    </Button>
                  </div>
                )
              })}

              {/* 选图结果不是文件：客户在小程序里点选，只回传文件名 */}
              <div className="file-box">
                <div className="file-box-h">
                  <b>选图结果</b>
                  <span className="muted-sm">
                    {(data?.selections ?? []).filter((x) => x.picked).length} / {(data?.selections ?? []).length}
                  </span>
                </div>
                <p className="muted-sm">客户选中的编号会回到这里，照着修就行</p>
                {(data?.selections ?? []).length ? (
                  <ul className="file-list">
                    {(data?.selections ?? []).map((x) => (
                      <li key={x.id}>
                        <span style={{ opacity: x.picked ? 1 : 0.45 }}>{x.file_name}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Empty title="客户还没选" />
                )}
                {status === 'selecting' ? <span className="muted-sm good">已自动开放选图 · 待客户选片</span> : null}
                {status === 'copied' ? <span className="muted-sm">选图入口已关闭</span> : null}
              </div>
            </div>

            <input
              ref={previewRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                const fs = Array.from(e.target.files ?? [])
                if (fs.length) void uploadMany('preview', fs)
                e.target.value = ''
              }}
            />
            <input
              ref={finalRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                const fs = Array.from(e.target.files ?? [])
                if (fs.length) void uploadMany('final', fs)
                e.target.value = ''
              }}
            />
          </Widget> : null}

          {/* 2.5 试修：只放"我发的图 / 客户认没认 / 客户说了什么" */}
          {vis.retouch ? (
            <Widget
              title="试修图"
              hint="上传即通知客户：一次动作完成传图 + 推进「试修待确认」；客户点「确认收图」才进下一阶段"
              right={
                <Button variant="primary" disabled={busy} onClick={() => retouchRef.current?.click()}>
                  上传试修图并通知客户
                </Button>
              }
            >
              <div className="shot-grid">
                {(data?.files ?? [])
                  .filter((f) => f.kind === 'final')
                  .slice(0, 12)
                  .map((f) => (
                    <figure key={f.id} className="shot-cell">
                      <img src={f.url} alt={f.name} />
                      <figcaption>{f.name}</figcaption>
                    </figure>
                  ))}
              </div>
              {!(data?.files ?? []).some((f) => f.kind === 'final') ? (
                <Empty title="还没传试修图" hint="点右上「上传试修图并通知客户」，传完客户立刻能看" />
              ) : null}
              <div className="settle-row">
                <span className="muted-sm">客户确认</span>
                <Badge tone="muted">还没确认</Badge>
                <span className="muted-sm">客户点了「确认收图」会自动进「待付尾款」</span>
              </div>
              {(data?.messages ?? []).length ? (
                <ul className="talk-list">
                  {(data?.messages ?? []).slice(-4).map((m) => (
                    <li key={m.id} className={m.sender === 'customer' ? 'from-customer' : 'from-studio'}>
                      <b>{m.sender === 'customer' ? '客户' : '你'}</b>
                      <span>{m.body}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </Widget>
          ) : null}

          {vis.plan ? <Widget
            title="拍摄计划"
            hint={planLocked ? '拍完了，计划只读；要补记请让店长改' : '客户的需求 & 你要做的事，出一次就够了'}
            right={
              <>
                <Button disabled={busy || planLocked} onClick={() => setEqOpen(true)}>
                  + 添加设备
                </Button>
                <Button disabled={busy || planLocked} onClick={() => planRef.current?.click()}>
                  + 加文件
                </Button>
              </>
            }
          >
            {planLocked ? (
              <p className="plan-note-readonly">{planNote || <span className="muted-sm">没有写计划备注</span>}</p>
            ) : (
              <textarea
                className="input"
                rows={3}
                placeholder="今天拍什么、几点到、谁在场"
                value={planNote}
                onChange={(e) => setPlanNote(e.target.value)}
                onBlur={() => void api.savePlan(id, { kind: 'studio_plan', note: planNote }).then(load)}
              />
            )}
            {(data?.files ?? []).some((f) => f.kind === 'plan') ? (
              <ul className="file-list plan-files">
                {(data?.files ?? [])
                  .filter((f) => f.kind === 'plan')
                  .map((f) => (
                    <li key={f.id} className="plan-file-row">
                      {IMAGE_EXT.test(f.name) || IMAGE_EXT.test(f.url) ? (
                        <a href={f.url} target="_blank" rel="noreferrer" title={f.name}>
                          <img className="plan-thumb" src={f.url} alt={f.name} />
                        </a>
                      ) : (
                        <span className="plan-file-tag">PDF</span>
                      )}
                      <a className="plan-file-name ellipsis" href={f.url} target="_blank" rel="noreferrer">
                        {f.name}
                      </a>
                      {!planLocked ? (
                        <button
                          className="icon-btn"
                          disabled={busy}
                          title="删除这个文件"
                          aria-label="删除这个文件"
                          onClick={() => void removeFile(f)}
                        >
                          ×
                        </button>
                      ) : null}
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="muted-sm">还没有参考图 / 计划文件；点右上「+ 加文件」传图片或 PDF。</p>
            )}
            <div className="plan-equipment">
              <p className="muted-sm">当天携带设备</p>
              {(data?.equipment ?? []).length === 0 ? (
                <span className="muted-sm">
                  还没有登记设备；点右上角「+ 添加设备」，或让手机端在「编辑清单」里加。
                </span>
              ) : (
                <ul className="file-list">
                  {(data?.equipment ?? []).map((e) => (
                    <li key={e.id}>
                      <span>{e.name || e.custom_label || '设备'}</span>
                      <span className="muted-sm">
                        {' '}
                        ×{e.qty ?? 1}
                        {e.role === 'optional' ? ' · 选带' : e.role === 'spare' ? ' · 备用' : ' · 必带'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <input
              ref={planRef}
              type="file"
              accept="image/*,application/pdf"
              multiple
              hidden
              onChange={(e) => {
                const fs = Array.from(e.target.files ?? [])
                if (fs.length) void uploadPlanFiles(fs)
                e.target.value = ''
              }}
            />
            <p className="muted-sm">
              这份清单和手机端「编辑清单」是同一份；到场逐件核对仍由摄影师在手机端「设备核对」里做。
            </p>
          </Widget> : null}

          {vis.copy ? <Widget
            title="拷贝作业"
            hint="原片不出这台电脑；这里只记它在哪、有没有校验过"
            right={<Badge tone={o?.copyFolder ? 'ok' : 'muted'}>{o?.copyFolder ? '已绑定' : '未绑定'}</Badge>}
          >
            <div className="settle-grid">
              <div className="settle-cell">
                <span className="muted-sm">源（存储卡）</span>
                <b>{card ? `${card.letter}: · ${card.files} 张` : '未检测'}</b>
                <span className="muted-sm">{card ? card.dcim : '点下面的「扫描插着的卡」'}</span>
              </div>
              <div className="settle-cell">
                <span className="muted-sm">目标位置</span>
                <b className="ellipsis">{o?.copyFolder ?? '—'}</b>
                <span className="muted-sm">按 QTNA-单号-阶段-序号 命名</span>
              </div>
              <div className="settle-cell">
                <span className="muted-sm">MD5 校验</span>
                <b>{o?.copyFolder ? '待校验' : '—'}</b>
                <span className="muted-sm">逐张比对，不一致不合并</span>
              </div>
              <div className="settle-cell">
                <span className="muted-sm">状态</span>
                <b>{o?.copiedAt ? '已拷贝' : '待拷贝'}</b>
                <span className="muted-sm">{o?.copiedAt ? new Date(o.copiedAt).toLocaleString('zh-CN', { hour12: false }) : ''}</span>
              </div>
            </div>
            {/* 拷贝完成即自动开放选图：这里不再有「开放选图」按钮，只留一句结论 + 手动关/重开的口子 */}
            {o?.copyFolder && (status === 'selecting' || status === 'copied') ? (
              <div className="settle-row copy-select-row">
                <span className="muted-sm">选图入口</span>
                {status === 'selecting' ? (
                  <>
                    <Badge tone="ok">已自动开放选图 · 待客户选片</Badge>
                    <Button disabled={busy} onClick={() => void run('close_select')}>
                      关闭选图
                    </Button>
                  </>
                ) : (
                  <>
                    <Badge tone="muted">已关闭</Badge>
                    <Button disabled={busy} onClick={() => void run('open_select')}>
                      重新开放选图
                    </Button>
                  </>
                )}
              </div>
            ) : null}
            {!o?.copyFolder ? (
              <>
                <div className="row" style={{ gap: 8, marginTop: 10, alignItems: 'center' }}>
                  <Button disabled={busy || !inDesktop} onClick={() => void scanCards()}>
                    {inDesktop ? '扫描插着的卡' : '读卡需要桌面版'}
                  </Button>
                  {cards.length > 0 ? (
                    <span className="muted-sm">
                      {cards.map((c) => (
                        <button
                          key={c.letter}
                          className="chip-btn"
                          onClick={() => pickCard(c)}
                          title="用这张卡，并自动填目标文件夹"
                        >
                          {c.letter}: {c.files} 张 · {(c.bytes / 1073741824).toFixed(1)} GB
                        </button>
                      ))}
                    </span>
                  ) : null}
                  {scanned && cards.length === 0 ? <span className="muted-sm">没找到带 DCIM 的卡</span> : null}
                </div>
              <div className="row" style={{ gap: 8, marginTop: 10, alignItems: 'flex-end' }}>
                <Field
                  label="目标文件夹"
                  value={folderDraft}
                  onChange={setFolderDraft}
                  placeholder="D:\\2026\\1203-CP30\\RAW"
                />
                <Button variant="primary" disabled={busy || copying || !folderDraft.trim()} onClick={() => void run('copy_done', { folder: folderDraft.trim() })}>
                  确认已拷贝
                </Button>
              </div>
              <div className="row" style={{ gap: 8, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <Button disabled={!inDesktop || !card || !folderDraft.trim() || busy || copying} onClick={() => void tryCopy(true)}>
                  预检（不复制）
                </Button>
                <Button
                  variant="primary"
                  disabled={!inDesktop || !card || !folderDraft.trim() || busy || copying}
                  onClick={() => void tryCopy(false)}
                >
                  {copying ? '复制中…' : '复制到「原图」'}
                </Button>
                <span className="muted-sm">{progress || (inDesktop ? '先扫描卡再点这里' : '读卡与复制只在桌面版可用')}</span>
              </div>
              {/* 真进度条：Rust 侧分片复制每 8MB/250ms emit 一次，窗口不再"转圈假死" */}
              {copying ? (
                <div className="copy-progress">
                  <div
                    className="copy-progress-track"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={copyPct}
                  >
                    <i style={{ width: `${copyPct}%` }} />
                  </div>
                  <div className="copy-progress-meta">
                    <span>{copyPhaseLabel}</span>
                    <span>{copyProg && copyProg.totalBytes > 0 ? `${gb(copyProg.bytes)} / ${gb(copyProg.totalBytes)} · ${copyPct}%` : ''}</span>
                  </div>
                  {copyProg?.file ? (
                    <span className="muted-sm ellipsis" title={copyProg.file}>
                      {copyProg.file}
                    </span>
                  ) : null}
                </div>
              ) : null}
              </>
            ) : null}
          </Widget> : null}

          {/* 3. 沟通（独立小组件） */}
          <Widget
            title="客户沟通"
            hint={status === 'delivered' ? '完单后按约定清理，这里不再显示历史' : '每个阶段留一条就够，别当微信聊天用'}
            right={
              <select className="input sm" value={stage} onChange={(e) => setStage(e.target.value as OrderStage)}>
                {(Object.keys(STAGE_LABEL) as OrderStage[]).map((s) => (
                  <option key={s} value={s}>
                    {STAGE_LABEL[s]}
                  </option>
                ))}
              </select>
            }
          >
            <ul className="talk-list">
              {(data?.messages ?? []).length ? (
                data!.messages.map((m) => (
                  <li key={m.id} className={m.sender === 'studio' ? 'me' : ''}>
                    <div className="talk-meta">
                      {m.sender === 'studio' ? '我' : '客户'} · {STAGE_LABEL[m.stage]}
                    </div>
                    <div className="talk-body">{m.body}</div>
                  </li>
                ))
              ) : (
                <Empty title={status === 'delivered' ? '已清理' : '还没有沟通记录'} />
              )}
            </ul>
            {status !== 'delivered' ? (
              <div className="talk-input">
                <input
                  className="input"
                  placeholder="发一条给客户的话（会显示在客户小程序里）"
                  value={talk}
                  onChange={(e) => setTalk(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void sendTalk()
                  }}
                />
                <Button disabled={busy || !talk.trim()} onClick={() => void sendTalk()}>
                  发送
                </Button>
              </div>
            ) : null}
          </Widget>
        </div>

        <aside className="widgets-side">
          <Widget title="客户">
            <div className="kv">
              <div>
                <span>称呼</span>
                <b>{o.contactName}</b>
              </div>
              <div>
                <span>手机</span>
                <b>{o.contactPhone}</b>
              </div>
              <div>
                <span>微信</span>
                <b>{o.contactWechat || '—'}</b>
              </div>
              <div>
                <span>备注</span>
                <b>{o.note || '—'}</b>
              </div>
            </div>
          </Widget>

          <Widget title="拍摄与金额">
            <div className="kv">
              <div>
                <span>套系</span>
                <b>{o.packageName}</b>
              </div>
              <div>
                <span>时间</span>
                <b>
                  {o.scheduledDate} {o.slotStart}–{o.slotEnd}
                </b>
              </div>
              <div>
                <span>地点</span>
                <b>{o.locationDetail || o.locationType}</b>
              </div>
              <div>
                <span>应收 / 已收</span>
                <b>
                  {yuan(o.totalAmount)} / {yuan(o.paidAmount)}
                </b>
              </div>
              <div>
                <span>待收</span>
                <b className={due > 0 ? 'warn-text' : ''}>{yuan(due)}</b>
              </div>
            </div>
          </Widget>





          {status !== 'pending_deposit' ? deadlineAside : null}

          <Widget title="操作记录">
            <ul className="log-list">
              {(data?.logs ?? []).slice(0, 12).map((l) => (
                <li key={l.id}>
                  <b>{l.action}</b>
                  <span className="muted-sm">{l.created_at.slice(5, 16).replace('T', ' ')}</span>
                </li>
              ))}
            </ul>
          </Widget>
        </aside>
      </div>

      {eqOpen ? (
        <PlanEquipmentSheet
          orderId={id}
          equipment={data?.equipment ?? []}
          onClose={() => setEqOpen(false)}
          onSaved={(count) => {
            setEqOpen(false)
            void load().then(() =>
              setMsg(
                count
                  ? `已保存当天携带设备 ${count} 件；手机端「设备核对」看到的是同一份。`
                  : '已清空当天携带设备清单。',
              ),
            )
          }}
        />
      ) : null}

      {finalizeOpen ? (
        <FinalizeDialog
          orderNo={o.orderNo}
          finalFiles={pickFiles}
          onClose={() => setFinalizeOpen(false)}
          onSubmit={submitFinalize}
        />
      ) : null}
    </div>
  )
}
