import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useAuth } from '../auth'
import { ApiError, api, getToken, type ScheduleTemplate, type Settings, type UserPrefs } from '../api'
import { Button } from '../ui'
import { useTheme } from '../theme'
import { clearLocalCache, allPrefs, exportPrefs, getPref, importPrefs, setPref } from '../lib/prefs'
import {
  getAutostartEnabled,
  isDesktopApp,
  setAutostartEnabled,
  syncCloseToTray,
} from '../lib/desktop'
import {
  openPluginDir,
  getBridgeStatus,
  installLrPlugin,
  installLrPluginToDocuments,
  pickPluginInstallDir,
  syncBridgeSession,
  type BridgeStatus,
} from '../lib/bridge'
import { BackdropSettings } from '../components/BackdropSettings'
import { saveBackdrop, useAppearance, type FontChoice } from '../components/Backdrop'

const FONT_OPTIONS: { value: FontChoice; label: string; sample: string }[] = [
  { value: 'system', label: '系统默认', sample: '0.3.0 原样，不换字' },
  { value: 'harmony', label: 'HarmonyOS', sample: '华为 HarmonyOS Sans，免费商用；没装自动回退' },
  { value: 'sourcehan', label: '思源黑体', sample: 'Source Han Sans，OFL；没装自动回退' },
]

const VIEW_MODES: [string, string][] = [
  ['table', '表格'],
  ['card', '卡片'],
  ['day', '按天'],
]
const COST_METHODS: [string, string][] = [
  ['times', '按出场次数'],
  ['value', '按购入价'],
  ['duration', '按角色时长'],
]

type TauriCore = { invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> }

/** 桌面版才有 window.__TAURI__（withGlobalTauri 打开）；浏览器预览里返回 null */
function tauriCore(): TauriCore | null {
  const w = window as unknown as { __TAURI__?: { core?: TauriCore } }
  return w.__TAURI__?.core ?? null
}

/** 设置页的一个分区：14px 粗体标题 + 12px 灰说明。 */
function Section({
  title,
  desc,
  readonly,
  children,
}: {
  title: string
  desc: string
  readonly?: boolean
  children: ReactNode
}) {
  return (
    <section className={`settings-section${readonly ? ' is-readonly' : ''}`}>
      <header className="settings-section-head">
        <h2>{title}</h2>
        <p>{desc}</p>
      </header>
      {children}
    </section>
  )
}

/** 一行两列：左边 label（可带 12px 说明），右边控件。 */
function Row({
  label,
  hint,
  block,
  children,
}: {
  label: string
  hint?: ReactNode
  block?: boolean
  children: ReactNode
}) {
  return (
    <div className={`settings-row${block ? ' is-block' : ''}`}>
      <dt>
        {label}
        {hint ? <small>{hint}</small> : null}
      </dt>
      <dd>{children}</dd>
    </div>
  )
}

/** 分段选择器：每行一个，值变化立即写 prefs（走 lib/prefs 的防抖同步）。 */
function Segmented({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: string
  options: { value: string; label: string }[]
  onChange: (v: string) => void
  ariaLabel: string
}) {
  return (
    <div className="segmented" role="group" aria-label={ariaLabel}>
      {options.map((o) => (
        <button type="button" key={o.value} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** 复选框：右侧单独一个 16px 方框，读屏用 aria-label。 */
function Check({
  checked,
  disabled,
  onChange,
  ariaLabel,
}: {
  checked: boolean
  disabled?: boolean
  onChange: (v: boolean) => void
  ariaLabel: string
}) {
  return (
    <input
      type="checkbox"
      className="settings-checkbox"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
      aria-label={ariaLabel}
    />
  )
}

/**
 * 设置页（0.5.1 重排）：四个分区 + 紧凑行，不再是一堆等宽大卡。
 *
 *   外观      —— 只影响观感（主题/字体/极简模式/订单列表怎么展示）
 *   背景与壁纸 —— 壁纸来源与玻璃参数（行内容来自 BackdropSettings）
 *   窗口与启动 —— 本机行为（关闭行为/开机自启/GPU 加速）
 *   数据      —— 导出/导入/清缓存/备份说明（店长）+ 本机设置导出导入（所有人）
 *   工作室    —— 店长专属（门店信息、营业规则、排期规则、通知、常用时间模板），
 *                非店长整区置灰只读（fieldset disabled + .is-readonly）。
 */
export default function AppSettings() {
  const { theme, setTheme } = useTheme()
  const { user } = useAuth()
  const isOwner = user?.role === 'admin'

  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [prefs, setPrefs] = useState<UserPrefs>({})
  const appearance = useAppearance()

  // GPU 加速是本机开关：Tauri 运行时改不了渲染进程，勾选只把偏好写进 gpu.json，
  // 下次启动时 main() 在建 WebView2 之前读它并决定要不要 --disable-gpu。
  const [gpu, setGpu] = useState<boolean | null>(null)
  const [gpuMsg, setGpuMsg] = useState('')

  // 桌面行为：开机自启读的是本机注册表/LaunchAgent；关闭行为存本机偏好并同步给 Rust。
  const [autostart, setAutostart] = useState<boolean | null>(null)
  const [autostartBusy, setAutostartBusy] = useState(false)
  const [autostartErr, setAutostartErr] = useState('')
  const [closeToTray, setCloseToTrayState] = useState<boolean>(() => getPref('closeToTray', true))
  const [closeToTrayErr, setCloseToTrayErr] = useState('')

  // 数据分区
  const backupInputRef = useRef<HTMLInputElement>(null)
  const [dataMsg, setDataMsg] = useState('')

  // PS / LR 插件：桥状态 + 安装入口（桥只在 127.0.0.1，token 由上面的 syncBridgeSession 同步）
  const [bridge, setBridge] = useState<BridgeStatus | null>(null)
  const [bridgeErr, setBridgeErr] = useState('')
  const [pluginMsg, setPluginMsg] = useState('')
  const [pluginBusy, setPluginBusy] = useState(false)

  // 工作室
  const [studioErr, setStudioErr] = useState('')
  const [studioName, setStudioName] = useState('')
  const [tagline, setTagline] = useState('')
  const [phone, setPhone] = useState('')
  const [intro, setIntro] = useState('')
  const [hours, setHours] = useState('09:00-19:00')
  const [deposit, setDeposit] = useState(30)
  const [notice, setNotice] = useState('')
  const [duration, setDuration] = useState(120)
  const [minSellable, setMinSellable] = useState(30)
  const [closedDays, setClosedDays] = useState<number[]>([])
  const [notifyRetouch, setNotifyRetouch] = useState(true)
  const [notifyDeliver, setNotifyDeliver] = useState(true)

  // 常用时间模板（原来在排期页里建，挪到这里统一管）
  const [tpls, setTpls] = useState<ScheduleTemplate[]>([])
  const [tplName, setTplName] = useState('')
  const [tplBusy, setTplBusy] = useState(false)
  const [tplRows, setTplRows] = useState<{ start: string; end: string; capacity: number }[]>([
    { start: '10:00', end: '12:00', capacity: 1 },
    { start: '12:30', end: '14:30', capacity: 1 },
    { start: '15:00', end: '17:00', capacity: 1 },
  ])

  useEffect(() => {
    void api
      .scheduleTemplates()
      .then(setTpls)
      .catch(() => setTpls([]))
  }, [])

  // 读本机 GPU 偏好（app_config_dir()/gpu.json）；浏览器预览里没有这个命令
  useEffect(() => {
    const core = tauriCore()
    if (!core) {
      setGpu(null)
      return
    }
    void core
      .invoke<boolean>('get_gpu')
      .then((v) => setGpu(!!v))
      .catch(() => setGpu(null))
  }, [])

  // 读本机开机自启状态（Windows 注册表 / macOS LaunchAgent）；浏览器预览里是 null
  useEffect(() => {
    void getAutostartEnabled().then(setAutostart)
  }, [])

  // 读 LrC 插件本地桥状态（浏览器预览里没有桥，返回 null）
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const status = await getBridgeStatus()
        if (alive) {
          setBridge(status)
          setBridgeErr('')
        }
      } catch (e) {
        if (alive) setBridgeErr(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  async function refreshBridge() {
    setBridgeErr('')
    try {
      await syncBridgeSession(true)
      setBridge(await getBridgeStatus())
    } catch (e) {
      setBridgeErr(e instanceof Error ? e.message : String(e))
    }
  }

  async function installToPickedDir() {
    setPluginBusy(true)
    setPluginMsg('')
    try {
      const dir = await pickPluginInstallDir()
      if (!dir) {
        setPluginMsg('已取消选择（没有复制任何文件）')
        return
      }
      const path = await installLrPlugin(dir)
      setPluginMsg(`已复制到：${path}。打开 LrC 的「文件 > 插件管理」，点「添加」，选中这个 .lrplugin 文件夹。`)
    } catch (e) {
      setPluginMsg(`安装失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setPluginBusy(false)
    }
  }

  async function installToDocuments() {
    setPluginBusy(true)
    setPluginMsg('')
    try {
      const path = await installLrPluginToDocuments()
      setPluginMsg(`已复制到：${path}。打开 LrC 的「文件 > 插件管理」，点「添加」，选中这个 .lrplugin 文件夹。`)
    } catch (e) {
      setPluginMsg(`安装失败：${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setPluginBusy(false)
    }
  }

  async function openPluginFolder() {
    setPluginMsg('')
    try {
      const path = await openPluginDir()
      setPluginMsg(`已打开：${path}`)
    } catch (e) {
      setPluginMsg(`打不开：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  async function toggleAutostart(enable: boolean) {
    setAutostartBusy(true)
    setAutostartErr('')
    try {
      await setAutostartEnabled(enable)
      setAutostart(enable)
    } catch (e) {
      // 失败就把复选框拨回去，并在下面显示红字，别让人以为已经生效
      setAutostart(!enable)
      setAutostartErr(
        `开机自启${enable ? '开启' : '关闭'}失败：${e instanceof Error ? e.message : String(e)}`,
      )
    } finally {
      setAutostartBusy(false)
    }
  }

  async function chooseCloseBehavior(toTray: boolean) {
    setCloseToTrayState(toTray)
    setPref('closeToTray', toTray)
    setCloseToTrayErr('')
    try {
      // 同步给 Rust：true 时 on_window_event 才拦截关闭、只把窗口藏起来
      await syncCloseToTray(toTray)
    } catch (e) {
      setCloseToTrayErr(
        `关闭行为同步失败：${e instanceof Error ? e.message : String(e)}`,
      )
    }
  }

  async function toggleGpu(enable: boolean) {
    const core = tauriCore()
    if (!core) return
    try {
      await core.invoke('set_gpu', { enable })
      setGpu(enable)
      setGpuMsg(`已${enable ? '开启' : '关闭'} GPU 加速：重启软件后生效（本窗口不会立刻变）。`)
    } catch (e) {
      setGpuMsg(`GPU 设置没保存成功：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  /** 存一个模板：时段由上面的编辑区决定，跟排期页里 + 时段是同一套规则 */
  async function addTemplate() {
    const name = tplName.trim()
    if (!name) return
    const windows = tplRows
      .filter((r) => r.start && r.end && r.start < r.end)
      .map((r) => ({ start: r.start, end: r.end, capacity: Number(r.capacity) || 0 }))
    if (windows.length === 0) {
      setMsg('至少要有一段有效时段（开始要早于结束）')
      return
    }
    setTplBusy(true)
    try {
      await api.createScheduleTemplate({ name, photographer: null, windows })
      setTpls(await api.scheduleTemplates())
      setTplName('')
      setMsg(`模板「${name}」已保存`)
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : '存模板失败')
    } finally {
      setTplBusy(false)
    }
  }

  function patchTplRow(i: number, patch: Partial<{ start: string; end: string; capacity: number }>) {
    setTplRows((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  }

  async function removeTemplate(id: string) {
    await api.deleteScheduleTemplate(id)
    setTpls(await api.scheduleTemplates())
  }

  useEffect(() => {
    void api
      .adminSettings()
      .then((s: Settings) => {
        const p = s.policies ?? {}
        setStudioName(p.studioName ?? '')
        setTagline(p.tagline ?? '')
        setPhone(p.phone ?? '')
        setIntro(p.studioIntro ?? '')
        setNotice(p.notice ?? '')
        setNotifyRetouch(p.notifyRetouch !== '0')
        setNotifyDeliver(p.notifyDeliver !== '0')
        if (s.businessHours) {
          setHours(`${s.businessHours.opensAt ?? '09:00'}-${s.businessHours.closesAt ?? '19:00'}`)
          setDuration(s.businessHours.defaultDurationMin ?? 120)
          setMinSellable(s.businessHours.minSellableMin ?? 30)
          setClosedDays(s.businessHours.closedWeekdays ?? [])
        }
        if (s.payment) setDeposit(Math.round(s.payment.depositRate * 100))
      })
      .catch(() => setStudioErr('读不到工作室设置（可能没有接口权限）'))

    // 本机缓存合并服务端偏好：以服务端为准，但本机新写的字段也别被空 payload 抹掉
    void api
      .prefs()
      .then((r) => setPrefs({ ...allPrefs(), ...(r.payload ?? {}) }))
      .catch(() => setPrefs(allPrefs()))
  }, [])

  async function saveStudio() {
    setBusy(true)
    setMsg('')
    setStudioErr('')
    try {
      const [opensAt, closesAt] = hours.split('-')
      await api.saveSettings({
        businessHours: {
          opensAt,
          closesAt,
          defaultDurationMin: duration,
          minSellableMin: minSellable,
          closedWeekdays: closedDays,
        },
        payment: { depositRate: deposit / 100 },
        policies: {
          studioName,
          tagline,
          phone,
          studioIntro: intro,
          notice,
          notifyRetouch: notifyRetouch ? '1' : '0',
          notifyDeliver: notifyDeliver ? '1' : '0',
        },
      } as unknown as Partial<Settings>)
      setMsg('工作室设置已保存，客户端下次打开即生效')
    } catch (e) {
      setStudioErr(e instanceof ApiError ? e.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  /** 单个偏好：写本机缓存（立即生效）+ 防抖同步服务端，并刷新页面上的状态 */
  function patchLocalPref(key: string, value: unknown) {
    setPref(key, value)
    setPrefs(allPrefs())
  }

  /** 导出全部数据（表结构 + 数据，不含照片本体） */
  async function exportBackup() {
    setDataMsg('')
    try {
      const r = await fetch('/api/admin/backup/export', { headers: { Authorization: `Bearer ${getToken()}` } })
      if (!r.ok) throw new ApiError(r.status, `导出失败（${r.status}）`)
      const blob = await r.blob()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `fastapp-backup-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(a.href)
      setDataMsg('已开始下载备份 JSON（不含照片本体）')
    } catch (e) {
      setDataMsg(e instanceof ApiError ? e.message : '导出失败')
    }
  }

  /** 导入备份：按主键覆盖，不合并 —— 所以必须先确认 */
  async function importBackup(file: File) {
    setDataMsg('')
    try {
      const data = JSON.parse(await file.text()) as unknown
      if (!window.confirm('导入会按主键覆盖服务器上对应的表（不合并），确认继续？')) return
      const r = await api.backupImport(data)
      const counts = Object.entries(r.counts)
        .map(([k, v]) => `${k} ${v}`)
        .join('、')
      setDataMsg(`导入完成：${counts || '没有数据变化'}`)
    } catch (e) {
      setDataMsg(e instanceof ApiError ? e.message : '导入失败：文件不是有效的备份 JSON')
    }
  }

  const viewMode = prefs.viewMode?.orders ?? 'table'
  const costMethod = String(prefs.costMethod ?? 'times')
  const minimalCards = Boolean(prefs.minimalCards ?? getPref('minimalCards', false))
  const autopublish = Boolean(prefs.autopublish ?? getPref('autopublish', false))

  return (
    <div className="settings-stack">
      <header>
        <h1 className="page-title">设置</h1>
        <p className="page-sub">
          前四组只影响你自己这台电脑/这个账号；最后一组「工作室」影响全店，只有店长能改。
        </p>
      </header>
      {msg ? <div className="alert ok">{msg}</div> : null}

      {/* ① 外观 */}
      <Section title="外观" desc="主题、字体与卡片形态；改了立刻生效，不需要保存。">
        <dl className="settings-rows">
          <Row label="主题">
            <Segmented
              value={theme}
              options={[
                { value: 'light', label: '浅色' },
                { value: 'dark', label: '深色' },
              ]}
              onChange={(v) => setTheme(v === 'dark' ? 'dark' : 'light')}
              ariaLabel="主题"
            />
          </Row>
          <Row
            label="字体"
            hint={FONT_OPTIONS.find((f) => f.value === appearance.font)?.sample}
          >
            <Segmented
              value={appearance.font}
              options={FONT_OPTIONS.map((f) => ({ value: f.value, label: f.label }))}
              onChange={(v) => saveBackdrop({ font: v as FontChoice })}
              ariaLabel="字体"
            />
          </Row>
          <Row
            label="极简模式"
            hint="去掉卡片底色，只留 1px 分隔线，像一篇长文档；壁纸下正文仍落在纸面上，不会糊在壁纸里。"
          >
            <label className="settings-check">
              <Check
                checked={minimalCards}
                onChange={(v) => patchLocalPref('minimalCards', v)}
                ariaLabel="极简模式（去掉卡片底色，只留分隔线）"
              />
              极简模式（去掉卡片底色，只留分隔线）
            </label>
          </Row>
          <Row label="订单列表怎么展示" hint="只影响列表页的排版，不改数据。">
            <Segmented
              value={viewMode}
              options={VIEW_MODES.map(([value, label]) => ({ value, label }))}
              onChange={(v) => void patchLocalPref('viewMode', { ...(prefs.viewMode ?? {}), orders: v })}
              ariaLabel="订单列表怎么展示"
            />
          </Row>
        </dl>
      </Section>

      {/* ② 背景与壁纸 */}
      <Section
        title="背景与壁纸"
        desc="只影响你这台电脑的观感；壁纸文件只在本次打开期间有效，观感参数存到账号里。"
      >
        <BackdropSettings />
      </Section>

      {/* ③ 窗口与启动 */}
      <Section title="窗口与启动" desc="本机行为，换设备要重新设置。">
        <dl className="settings-rows">
          <Row label="关闭主窗口时" hint="最小化到托盘后，点托盘图标可以再打开。">
            <Segmented
              value={closeToTray ? 'tray' : 'quit'}
              options={[
                { value: 'tray', label: '最小化到托盘' },
                { value: 'quit', label: '直接退出' },
              ]}
              onChange={(v) => void chooseCloseBehavior(v === 'tray')}
              ariaLabel="关闭主窗口时"
            />
          </Row>
          {closeToTrayErr ? (
            <Row label=" " block>
              <span className="warn-hint">{closeToTrayErr}</span>
            </Row>
          ) : null}
          <Row
            label="开机自动启动"
            hint={
              autostart === null
                ? '只在桌面版里可设置（浏览器预览没有这一项）。'
                : '写进本机自启动项（Windows 注册表 Run），换设备要重新勾。'
            }
          >
            <Check
              checked={autostart ?? false}
              disabled={autostart === null || autostartBusy}
              onChange={(v) => void toggleAutostart(v)}
              ariaLabel="开机自动启动"
            />
          </Row>
          {autostartErr ? (
            <Row label=" " block>
              <span className="warn-hint">{autostartErr}</span>
            </Row>
          ) : null}
          <Row
            label="GPU 加速"
            hint={
              gpu === null
                ? '只在桌面版里可设置（浏览器预览没有这一项）。'
                : '用于动态壁纸；关掉可兼容老显卡 / 排查画面问题。改动写入本机 gpu.json，重启软件后生效。'
            }
          >
            <Check
              checked={gpu ?? false}
              disabled={gpu === null}
              onChange={(v) => void toggleGpu(v)}
              ariaLabel="GPU 加速"
            />
          </Row>
          {gpuMsg ? (
            <Row label=" " block>
              <span className="gpu-hint">{gpuMsg}</span>
            </Row>
          ) : null}
        </dl>
      </Section>

      {/* ④ 数据 */}
      <Section title="数据" desc="备份/恢复的是服务器上的业务数据；本机设置只在这台电脑上。">
        <dl className="settings-rows">
          <Row
            label="导出全部数据"
            hint={
              isOwner
                ? '一份 JSON（表结构 + 数据），不含照片本体。'
                : '只有店长能导出整店数据。'
            }
          >
            <Button onClick={() => void exportBackup()} disabled={!isOwner}>
              导出全部数据
            </Button>
          </Row>
          <Row label="导入备份" hint="按主键覆盖，不合并；导入前会再确认一次。">
            <input
              ref={backupInputRef}
              type="file"
              accept="application/json"
              className="wp-file-input"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void importBackup(f)
                e.target.value = ''
              }}
            />
            <Button onClick={() => backupInputRef.current?.click()} disabled={!isOwner}>
              选择备份文件…
            </Button>
          </Row>
          <Row label="清除本机缓存" hint="只清本机登录态与设置，服务器上的订单/数据都不动（会退出登录）。">
            <Button variant="ghost" onClick={() => clearLocalCache()}>
              清除本机缓存
            </Button>
          </Row>
          <Row label="备份说明">
            <span className="field-hint" style={{ textAlign: 'left', margin: 0 }}>
              备份 JSON 含表结构与数据，不含照片文件；恢复按主键覆盖。本机设置（壁纸/字体/桌面行为）不走这份备份，
              用下面的「导出本机设置」单独带走。
            </span>
          </Row>
          <Row label="本机设置" hint="只在这台电脑上，换设备要自己带过去。">
            <Button onClick={() => exportPrefs()}>导出本机设置</Button>
            <Button onClick={() => void importPrefs()}>导入本机设置</Button>
          </Row>
          <Row label="设备收益怎么算" hint="只影响统计页的口径，不改账目。">
            <Segmented
              value={costMethod}
              options={COST_METHODS.map(([value, label]) => ({ value, label }))}
              onChange={(v) => patchLocalPref('costMethod', v)}
              ariaLabel="设备收益怎么算"
            />
          </Row>
          <Row label="发布与预览" hint="不勾 = 先存草稿，手动点发布。">
            <label className="settings-check">
              <Check
                checked={autopublish}
                onChange={(v) => patchLocalPref('autopublish', v)}
                ariaLabel="小程序内容改完自动发布"
              />
              小程序内容改完自动发布
            </label>
          </Row>
        </dl>
        {dataMsg ? <div className="alert ok" style={{ marginTop: 10 }}>{dataMsg}</div> : null}
      </Section>

      {/* ⑤ PS / LR 插件（本机桥 + 安装） */}
      <Section
        title="PS / LR 插件"
        desc="Lightroom Classic 插件只和本机 127.0.0.1 的桥通信，由桌面端代它连服务器；插件本身不联网、不保存密码。"
      >
        <dl className="settings-rows">
          <Row label="本地桥" hint="桌面端开着就自动在 17321~17329 里挑一个空闲端口。" block>
            <span className="field-hint" style={{ textAlign: 'left', margin: 0 }}>
              {bridge
                ? bridge.running
                  ? `运行中：127.0.0.1:${bridge.port ?? '?'}${bridge.hasToken ? '' : '（还没拿到登录凭证，重新登录一次即可）'}`
                  : `没有运行：17321~17329 可能都被占用，重启桌面端试试。${bridge.hasToken ? '' : '当前也没有登录凭证。'}`
                : bridgeErr
                  ? `读取失败：${bridgeErr}`
                  : isDesktopApp()
                    ? '正在读取…'
                    : '浏览器预览里没有本地桥，请在桌面端查看。'}
            </span>
            <Button variant="ghost" onClick={() => void refreshBridge()}>
              刷新状态
            </Button>
          </Row>
          <Row label="插件目录" hint="「文档」下这一份是安装源；LrC 里要把它添加进插件管理器。" block>
            <span className="field-hint" style={{ textAlign: 'left', margin: 0 }}>
              {bridge?.pluginDir || '文档/qtna-bridge.lrplugin'}
            </span>
            <Button variant="ghost" onClick={() => void openPluginFolder()} disabled={!isDesktopApp()}>
              打开插件目录
            </Button>
          </Row>
          <Row label="安装 LrC 插件" hint="选一个目录复制一份 .lrplugin；乱选目录不影响，删掉即可。" block>
            <Button onClick={() => void installToPickedDir()} disabled={!isDesktopApp() || pluginBusy}>
              选择目录并安装
            </Button>
            <Button variant="ghost" onClick={() => void installToDocuments()} disabled={!isDesktopApp() || pluginBusy}>
              装到「文档」
            </Button>
          </Row>
          {pluginMsg ? (
            <Row label=" " block>
              <span className="field-hint" style={{ textAlign: 'left', margin: 0 }}>
                {pluginMsg}
              </span>
            </Row>
          ) : null}
        </dl>
      </Section>

      {/* ⑤ 工作室（店长专属） */}
      <Section
        title="工作室"
        desc={isOwner ? '这些设置影响全店客户看到的内容。' : '只有店长能改；这里整区置灰只读。'}
        readonly={!isOwner}
      >
        <fieldset className="settings-fieldset" disabled={!isOwner}>
          {studioErr ? <div className="alert ok">{studioErr}</div> : null}

          <h3 className="settings-sub-title">门店信息</h3>
          <dl className="settings-rows">
            <Row label="门店名称">
              <input className="input" value={studioName} onChange={(e) => setStudioName(e.target.value)} placeholder="两小只摄影" />
            </Row>
            <Row label="一句话标语">
              <input className="input" value={tagline} onChange={(e) => setTagline(e.target.value)} placeholder="记录两个人的样子" />
            </Row>
            <Row label="联系电话">
              <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="用于小程序页脚展示" />
            </Row>
            <Row label="门店简介" block>
              <textarea
                className="input"
                value={intro}
                onChange={(e) => setIntro(e.target.value)}
                placeholder="小程序首页展示的一段话，可换行"
              />
            </Row>
          </dl>

          <h3 className="settings-sub-title">营业规则</h3>
          <dl className="settings-rows">
            <Row label="营业时间" hint="格式 HH:MM-HH:MM">
              <input className="input" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="09:00-19:00" />
            </Row>
            <Row label="定金比例（%）" hint="下单时先付的比例">
              <input
                className="input"
                type="number"
                value={String(deposit)}
                onChange={(e) => setDeposit(Number(e.target.value))}
              />
            </Row>
          </dl>

          <h3 className="settings-sub-title">排期规则</h3>
          <dl className="settings-rows">
            <Row label="默认拍摄时长（分钟）" hint="时长决定客户能选哪些时段：一档 120 分钟，一天 9 小时就只放得下 3 档。">
              <input
                className="input"
                type="number"
                value={String(duration)}
                onChange={(e) => setDuration(Number(e.target.value))}
              />
            </Row>
            <Row label="最短可售时长（分钟）">
              <input
                className="input"
                type="number"
                value={String(minSellable)}
                onChange={(e) => setMinSellable(Number(e.target.value))}
              />
            </Row>
            <Row label="固定闭店日" block>
              <div className="perm-grid">
                {['日', '一', '二', '三', '四', '五', '六'].map((d, i) => (
                  <label key={d} className="perm-item">
                    <input
                      type="checkbox"
                      checked={closedDays.includes(i)}
                      onChange={(e) =>
                        setClosedDays((prev) => (e.target.checked ? [...prev, i] : prev.filter((x) => x !== i)))
                      }
                    />
                    周{d}
                  </label>
                ))}
              </div>
            </Row>
          </dl>

          <h3 className="settings-sub-title">通知</h3>
          <dl className="settings-rows">
            <Row label="试修图上传后通知客户" hint="给客户发订阅消息。">
              <Check checked={notifyRetouch} onChange={setNotifyRetouch} ariaLabel="试修图上传后通知客户" />
            </Row>
            <Row label="完单交付后通知客户" hint="给客户发订阅消息。">
              <Check checked={notifyDeliver} onChange={setNotifyDeliver} ariaLabel="完单交付后通知客户" />
            </Row>
            <Row label="给客户的须知" block>
              <textarea
                className="input"
                value={notice}
                onChange={(e) => setNotice(e.target.value)}
                placeholder="下单须知/改期规则等，展示给客户"
              />
            </Row>
          </dl>

          <h3 className="settings-sub-title">常用时间模板</h3>
          <p className="field-hint" style={{ margin: '0 0 8px' }}>
            排期页里"套用模板"就是从这里取的。模板只规定时段的起点终点，不影响哪天接单。
          </p>
          {tpls.length === 0 ? (
            <p className="field-hint">还没有模板。按下面的规则存一个，之后排期时一键套用。</p>
          ) : (
            <div className="tpl-list">
              {tpls.map((t) => (
                <div className="tpl-row" key={t.id}>
                  <div>
                    <b>{t.name}</b>
                    <small>{t.windows.map((w) => `${w.start}-${w.end}`).join(' / ')}</small>
                  </div>
                  <button className="link-btn" onClick={() => void removeTemplate(t.id)}>
                    删除
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="win-list">
            {tplRows.map((r, i) => (
              <div className="win-row" key={i}>
                <input
                  className="input sm"
                  type="time"
                  value={r.start}
                  onChange={(e) => patchTplRow(i, { start: e.target.value })}
                />
                <span className="win-dash">–</span>
                <input
                  className="input sm"
                  type="time"
                  value={r.end}
                  onChange={(e) => patchTplRow(i, { end: e.target.value })}
                />
                <div className="win-meta">
                  <label className="win-cap">
                    可接
                    <input
                      className="input sm num"
                      type="number"
                      min={0}
                      max={20}
                      value={r.capacity}
                      onChange={(e) => patchTplRow(i, { capacity: Number(e.target.value) || 0 })}
                    />
                    单
                  </label>
                  <button
                    className="win-del"
                    onClick={() => setTplRows((rows) => rows.filter((_, j) => j !== i))}
                    aria-label="删除这段"
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="row wrap" style={{ gap: 8, marginTop: 10, alignItems: 'flex-end' }}>
            <Button
              onClick={() =>
                setTplRows((rows) => {
                  const last = rows[rows.length - 1]
                  const start = last ? last.end : '10:00'
                  const [h, m] = start.split(':').map(Number)
                  const endH = String((h + 2) % 24).padStart(2, '0')
                  return [...rows, { start, end: `${endH}:${String(m).padStart(2, '0')}`, capacity: 1 }]
                })
              }
            >
              + 时段
            </Button>
            <input
              className="input"
              style={{ width: 220, flex: '0 0 220px' }}
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              placeholder="模板名称，如：漫展默认三段"
            />
            <Button variant="primary" onClick={() => void addTemplate()} disabled={!tplName.trim() || tplBusy}>
              保存为模板
            </Button>
          </div>

          <div className="settings-actions">
            <Button onClick={() => void saveStudio()} disabled={busy || !isOwner}>
              保存工作室设置
            </Button>
            {!isOwner ? <span className="field-hint">只有店长能改这一组</span> : null}
          </div>
        </fieldset>
      </Section>
    </div>
  )
}
