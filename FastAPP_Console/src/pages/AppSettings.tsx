import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../auth'
import { ApiError, api, getToken, type MailConfig, type ParticleMode, type ParticlePrefs, type ScheduleTemplate, type Settings, type UserPrefs } from '../api'
import { Badge, Button, Card, Checkbox, Empty, Field, Segmented, SectionTitle } from '../ui'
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
  getPluginBridgeDiag,
  pluginDiagToText,
  installLrPlugin,
  installLrPluginToDocuments,
  pickPluginInstallDir,
  syncBridgeSession,
  type BridgeStatus,
  type PluginBridgeDiag,
} from '../lib/bridge'
import { BackdropSettings } from '../components/BackdropSettings'
import ParticleTitle from '../components/ParticleTitle'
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

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

type TauriCore = { invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> }

/** 桌面版才有 window.__TAURI__（withGlobalTauri 打开）；浏览器预览里返回 null */
function tauriCore(): TauriCore | null {
  const w = window as unknown as { __TAURI__?: { core?: TauriCore } }
  return w.__TAURI__?.core ?? null
}

/**
 * 设置页（0.6.2 阶段 B 校准）：三组语义分区的组件化版本。
 *
 *   工作室设置 —— 影响全店（排期规则/通知/常用时间模板/数据备份），店长专属；
 *     （0.6.9：「门店信息」「营业规则」两张卡删了——门店名/标语/电话/微信/简介在「内容管理 →
 *      门店与文案」的 Studio 编辑器里，营业时间/定金比例/预约须知也在那儿，避免两处都能改。）
 *   我的设置   —— 只影响这台电脑与这个账号（外观/壁纸/窗口启动/本机数据）；
 *   PS / LR 插件 —— 本机桥与插件安装。
 *
 * 所有控件来自 src/ui.tsx；页面内不再有内联样式与裸 button/checkbox。
 */
const SETTINGS_CARD_KEYS = [
  'studio-schedule',
  'studio-client-terms',
  'studio-notice',
  'studio-templates',
  'studio-backup',
  'studio-mail',
  'me-appearance',
  'me-particle',
  'me-backdrop',
  'me-window',
  'me-data',
  'plugins',
] as const
type SettingsCardKey = (typeof SETTINGS_CARD_KEYS)[number]
const OPEN_STORAGE_PREFIX = 'qtna.settings.open.'

/** 0.6.9：默认只展开工作室设置的「排期规则」；其余收起。localStorage 里存过的值优先。 */
function loadOpenCards(): Record<SettingsCardKey, boolean> {
  const out = Object.fromEntries(SETTINGS_CARD_KEYS.map((k) => [k, k === 'studio-schedule'])) as Record<SettingsCardKey, boolean>
  try {
    for (const k of SETTINGS_CARD_KEYS) {
      const raw = localStorage.getItem(OPEN_STORAGE_PREFIX + k)
      if (raw !== null) out[k] = raw === '1'
    }
  } catch {
    /* localStorage 不可用时退回默认值 */
  }
  return out
}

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
  const [bridgeDiag, setBridgeDiag] = useState<PluginBridgeDiag | null>(null)
  const [bridgeErr, setBridgeErr] = useState('')
  const [pluginMsg, setPluginMsg] = useState('')
  const [pluginBusy, setPluginBusy] = useState(false)

  // 工作室
  const [studioErr, setStudioErr] = useState('')
  const [duration, setDuration] = useState(120)
  const [minSellable, setMinSellable] = useState(30)
  const [closedDays, setClosedDays] = useState<number[]>([])
  const [notifyRetouch, setNotifyRetouch] = useState(true)
  const [notifyDeliver, setNotifyDeliver] = useState(true)

  // 邮件通知：配置存在后端 settings.mailConfig，密码永远不会回传，只回 hasPass。
  // 摄影师也能读到状态（enabled / 主机 / 账号），但只有店长能改。
  const [mail, setMail] = useState<MailConfig | null>(null)
  const [mailForm, setMailForm] = useState({
    enabled: false,
    host: '',
    port: 465,
    secure: true,
    user: '',
    pass: '',
    from: '',
    fromName: '',
  })
  const [mailErr, setMailErr] = useState('')
  const [mailMsg, setMailMsg] = useState('')
  const [mailBusy, setMailBusy] = useState(false)
  const [testBusy, setTestBusy] = useState(false)

  // 客户约定：影响所有单的两条规则，存在 settings.policies；店长与摄影都能改（后端同样放行）。
  // 保存时把读到的整份 policies 一起带上再覆盖这两键，别的 policies 键不会被冲掉。
  const [policies, setPolicies] = useState<Record<string, string>>({})
  const [locationLockDays, setLocationLockDays] = useState(5)
  const [downloadExpireDays, setDownloadExpireDays] = useState(7)
  // 交期承诺的默认天数：下单时按「套餐值 ?? 这里」算两个截止日
  const [slaSelectDays, setSlaSelectDays] = useState(5)
  const [slaDeliverDays, setSlaDeliverDays] = useState(15)
  const [clientErr, setClientErr] = useState('')
  const [clientMsg, setClientMsg] = useState('')
  const [clientBusy, setClientBusy] = useState(false)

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
        const diag = await getPluginBridgeDiag()
        if (alive) setBridgeDiag(diag)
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
      setBridgeDiag(await getPluginBridgeDiag())
    } catch (e) {
      setBridgeErr(e instanceof Error ? e.message : String(e))
    }
  }

  async function copyPluginDiag() {
    if (!isDesktopApp()) {
      setPluginMsg('浏览器预览里没有本机桥，请在桌面端打开设置页复制。')
      return
    }
    try {
      const text = pluginDiagToText(bridgeDiag)
      await navigator.clipboard.writeText(text)
      setPluginMsg('诊断信息已复制；把它粘贴发给工作室即可（面板里点「诊」看到的是同一套口径）。')
    } catch {
      setPluginMsg('复制失败：系统剪贴板被占用，请稍后再点一次。')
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
        setPolicies(p)
        setNotifyRetouch(p.notifyRetouch !== '0')
        setNotifyDeliver(p.notifyDeliver !== '0')
        // 两条规则缺省时后端已补 '5'/'7'；这里仍用 ?? 兜一层，老版本后端也能用
        const lock = Number(p.locationLockDays ?? '5')
        const expire = Number(p.downloadExpireDays ?? '7')
        setLocationLockDays(Number.isFinite(lock) ? lock : 5)
        setDownloadExpireDays(Number.isFinite(expire) ? expire : 7)
        const slaSelect = Number(p.slaSelectDays ?? '5')
        const slaDeliver = Number(p.slaDeliverDays ?? '15')
        setSlaSelectDays(Number.isFinite(slaSelect) ? slaSelect : 5)
        setSlaDeliverDays(Number.isFinite(slaDeliver) ? slaDeliver : 15)
        if (s.businessHours) {
          setDuration(s.businessHours.defaultDurationMin ?? 120)
          setMinSellable(s.businessHours.minSellableMin ?? 30)
          setClosedDays(s.businessHours.closedWeekdays ?? [])
        }
      })
      .catch(() => setStudioErr('读不到工作室设置（可能没有接口权限）'))

    // 本机缓存合并服务端偏好：以服务端为准，但本机新写的字段也别被空 payload 抹掉
    void api
      .prefs()
      .then((r) => setPrefs({ ...allPrefs(), ...(r.payload ?? {}) }))
      .catch(() => setPrefs(allPrefs()))
  }, [])

  // 读邮件配置：摄影师也能读（用于看状态），密码字段只有 hasPass。
  useEffect(() => {
    void api
      .mailConfig()
      .then((c) => {
        setMail(c)
        setMailForm({
          enabled: c.enabled,
          host: c.host,
          port: c.port,
          secure: c.secure,
          user: c.user,
          pass: '',
          from: c.from,
          fromName: c.fromName,
        })
      })
      .catch(() => setMailErr('读不到邮件配置（可能后端还没部署这个接口）'))
  }, [])

  async function saveStudio() {
    setBusy(true)
    setMsg('')
    setStudioErr('')
    try {
      await api.saveSettings({
        // 0.6.9：营业时间/定金已搬到「内容管理 → 门店与文案 → 营业与规则」，
        // 这里只保存排期规则与通知开关（backend 对 businessHours 是半更新，别的字段不会被冲掉）。
        businessHours: {
          defaultDurationMin: duration,
          minSellableMin: minSellable,
          closedWeekdays: closedDays,
        },
        policies: {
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

  /** 客户约定单独保存：摄影也能改，所以不等「保存工作室设置」那个店长专属按钮。 */
  async function saveClientTerms() {
    setClientErr('')
    setClientMsg('')
    const lock = Math.round(locationLockDays)
    const expire = Math.round(downloadExpireDays)
    if (!Number.isFinite(lock) || lock < 0 || lock > 60) {
      setClientErr('改地点锁定期要填 0–60 的整数（0 = 不额外限制）')
      return
    }
    if (!Number.isFinite(expire) || expire < 7 || expire > 730) {
      setClientErr('取件保存期要填 7–730 的整数（天）')
      return
    }
    const slaSelect = Math.round(slaSelectDays)
    const slaDeliver = Math.round(slaDeliverDays)
    if (!Number.isFinite(slaSelect) || slaSelect < 1 || slaSelect > 90) {
      setClientErr('选图默认天数要填 1–90 的整数（天）')
      return
    }
    if (!Number.isFinite(slaDeliver) || slaDeliver < 1 || slaDeliver > 180) {
      setClientErr('交付默认天数要填 1–180 的整数（天）')
      return
    }
    setClientBusy(true)
    try {
      const merged: Record<string, string> = {
        ...policies,
        locationLockDays: String(lock),
        downloadExpireDays: String(expire),
        slaSelectDays: String(slaSelect),
        slaDeliverDays: String(slaDeliver),
      }
      await api.saveSettings({ policies: merged } as unknown as Partial<Settings>)
      setPolicies(merged)
      setClientMsg('已保存，对所有订单生效')
    } catch (e) {
      setClientErr(e instanceof ApiError ? e.message : '保存失败')
    } finally {
      setClientBusy(false)
    }
  }

  /** 保存邮件配置：pass 留空 = 保持原密码（后端约定），所以空串照传。 */
  async function saveMail() {
    setMailBusy(true)
    setMailErr('')
    setMailMsg('')
    try {
      const c = await api.saveMailConfig({
        enabled: mailForm.enabled,
        host: mailForm.host.trim(),
        port: Number(mailForm.port) || 465,
        secure: mailForm.secure,
        user: mailForm.user.trim(),
        pass: mailForm.pass,
        from: mailForm.from.trim(),
        fromName: mailForm.fromName.trim(),
      })
      setMail(c)
      setMailForm((f) => ({ ...f, pass: '' }))
      setMailMsg(
        c.hasPass
          ? '邮件配置已保存；新订单会按这个配置发给对应摄影师。'
          : '邮件配置已保存，但还没填密码/授权码，暂时不会发信。',
      )
    } catch (e) {
      setMailErr(e instanceof ApiError ? e.message : '保存失败')
    } finally {
      setMailBusy(false)
    }
  }

  /** 测试发信：弹窗问收件人，用已保存的配置真发一封（失败带回 SMTP 原始错误）。 */
  async function testMail() {
    const to = window.prompt('测试发信：填一个收件邮箱（先保存配置再测）', mail?.from || mail?.user || '')
    if (!to || !to.trim()) return
    setTestBusy(true)
    setMailErr('')
    setMailMsg('')
    try {
      const r = await api.testMailConfig(to.trim())
      if (r.ok) setMailMsg(`测试邮件已发出：${r.message}`)
      else setMailErr(`测试失败：${r.message}`)
    } catch (e) {
      setMailErr(e instanceof ApiError ? e.message : '测试失败')
    } finally {
      setTestBusy(false)
    }
  }

  /** 单个偏好：写本机缓存（立即生效）+ 防抖同步服务端，并刷新页面上的状态 */
  function patchLocalPref(key: string, value: unknown) {
    setPref(key, value)
    setPrefs(allPrefs())
  }

  // 首页粒子：三项都即时写 prefs（setPref 会通知 ParticleTitle 重渲染），不等「保存」。
  const particle = (prefs.particle ?? {}) as ParticlePrefs
  const particleText = particle.text ?? ''
  const particleColors = particle.colors ?? 'rainbow'
  const particleCount = particle.count ?? 3000
  function patchParticle(patch: Partial<ParticlePrefs>) {
    patchLocalPref('particle', { ...particle, ...patch })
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

  // 0.6.5：设置页卡片折叠（默认只开第一张；状态写 localStorage，刷新还原）
  const [openCards, setOpenCards] = useState(loadOpenCards)
  const allOpen = SETTINGS_CARD_KEYS.every((k) => openCards[k])
  const setCardOpen = (key: SettingsCardKey, next: boolean) => {
    setOpenCards((prev) => ({ ...prev, [key]: next }))
    try {
      localStorage.setItem(OPEN_STORAGE_PREFIX + key, next ? '1' : '0')
    } catch {
      /* 隐私模式下写不进去就算了 */
    }
  }
  const toggleCard = (key: SettingsCardKey) => setCardOpen(key, !openCards[key])
  const setAllCardsOpen = (next: boolean) => {
    for (const k of SETTINGS_CARD_KEYS) {
      try {
        localStorage.setItem(OPEN_STORAGE_PREFIX + k, next ? '1' : '0')
      } catch {
        /* 同上 */
      }
    }
    setOpenCards(Object.fromEntries(SETTINGS_CARD_KEYS.map((k) => [k, next])) as Record<SettingsCardKey, boolean>)
  }

  return (
    <div className="settings-page">
      <header className="settings-head">
        <div className="settings-head-text">
          <h1 className="page-title">设置</h1>
          <p className="page-sub">
            分三组：工作室设置影响全店；我的设置只影响这台电脑；PS / LR 插件装在本机。改了立刻生效的会写明，不需要保存。
          </p>
        </div>
        <div className="settings-head-actions">
          <Button variant="ghost" size="sm" onClick={() => setAllCardsOpen(!allOpen)}>
            {allOpen ? '全部收起' : '全部展开'}
          </Button>
        </div>
      </header>
      {msg ? <div className="alert ok">{msg}</div> : null}

      {/* ① 工作室设置（影响全店，店长专属） */}
      <div className="settings-group">
        <SectionTitle
          title="工作室设置"
          desc={
            isOwner
              ? '影响全店：排期规则、客户约定、通知、常用时间模板与数据备份；改完点最下面的「保存工作室设置」。门店信息与营业时间/定金/预约须知在「内容管理 → 门店与文案」里改。'
              : '只有「客户约定」摄影可以自己改；这一组的其它设置现在是只读。'
          }
          badge={isOwner ? null : <Badge tone="muted">部分只读</Badge>}
        />
        {/* 客户约定摄影也能改，所以这组不再整体 disabled；其余卡片各自包在 disabled 的 fieldset 里 */}
        <div className="settings-fieldset-plain">
          {studioErr ? <div className="alert ok">{studioErr}</div> : null}

          {/* 0.6.9 密度回收：宽屏把「工作室设置」剩下的 4 张卡排成两列 */}
          <div className="settings-cards">
          <fieldset className="settings-fieldset-contents" disabled={!isOwner}>
          <Card collapsible open={openCards['studio-schedule']} onToggle={() => toggleCard('studio-schedule')} collapseKey="studio-schedule" title="排期规则" desc="时长决定客户能选哪些时段；闭店日不接单。">
            <div className="settings-fields">
              <Field
                layout="inline"
                label="默认拍摄时长（分钟）"
                hint="一档 120 分钟时，一天 9 小时只放得下 3 档。"
              >
                <input
                  className="input settings-num"
                  type="number"
                  value={String(duration)}
                  onChange={(e) => setDuration(Number(e.target.value))}
                />
              </Field>
              <Field layout="inline" label="最短可售时长（分钟）">
                <input
                  className="input settings-num"
                  type="number"
                  value={String(minSellable)}
                  onChange={(e) => setMinSellable(Number(e.target.value))}
                />
              </Field>
              <Field layout="inline" label="固定闭店日" hint="勾选的星期不接单，客户看不到可约时段。">
                <div className="settings-checks">
                  {WEEKDAYS.map((d, i) => (
                    <Checkbox
                      key={d}
                      checked={closedDays.includes(i)}
                      label={`周${d}`}
                      onChange={(checked) =>
                        setClosedDays((prev) =>
                          checked ? [...prev, i] : prev.filter((x) => x !== i),
                        )
                      }
                    />
                  ))}
                </div>
              </Field>
            </div>
          </Card>

          </fieldset>

          {/* 客户约定：影响所有订单的两条规则；店长与摄影都能改，单独一个保存按钮 */}
          <Card collapsible open={openCards['studio-client-terms']} onToggle={() => toggleCard('studio-client-terms')} collapseKey="studio-client-terms" title="客户约定" desc="全店规则：这几项对所有订单生效；店长和摄影都能改。">
            <div className="settings-fields">
              <Field
                layout="inline"
                label="改地点锁定期（天）"
                hint="客户在开拍前 N 天内不能再改拍摄地点；0 = 只要还在「待拍摄」就能改，不额外限制。"
              >
                <input
                  className="input settings-num"
                  type="number"
                  min={0}
                  max={60}
                  step={1}
                  value={String(locationLockDays)}
                  onChange={(e) => setLocationLockDays(Number(e.target.value))}
                  disabled={clientBusy}
                />
              </Field>
              <Field
                layout="inline"
                label="取件保存期（天）"
                hint="交付后客户可下载的时长，7–730 天；到期后由你决定续期或转冷存。"
              >
                <input
                  className="input settings-num"
                  type="number"
                  min={7}
                  max={730}
                  step={1}
                  value={String(downloadExpireDays)}
                  onChange={(e) => setDownloadExpireDays(Number(e.target.value))}
                  disabled={clientBusy}
                />
              </Field>
              <Field
                layout="inline"
                label="选图默认天数（天）"
                hint="下单时自动算「选图截止 = 拍摄日 + N 天」；套餐里单独设了值就用套餐的。1–90。"
              >
                <input
                  className="input settings-num"
                  type="number"
                  min={1}
                  max={90}
                  step={1}
                  value={String(slaSelectDays)}
                  onChange={(e) => setSlaSelectDays(Number(e.target.value))}
                  disabled={clientBusy}
                />
              </Field>
              <Field
                layout="inline"
                label="交付默认天数（天）"
                hint="下单时自动算「交付截止 = 拍摄日 + N 天」；套餐里单独设了值就用套餐的。1–180。"
              >
                <input
                  className="input settings-num"
                  type="number"
                  min={1}
                  max={180}
                  step={1}
                  value={String(slaDeliverDays)}
                  onChange={(e) => setSlaDeliverDays(Number(e.target.value))}
                  disabled={clientBusy}
                />
              </Field>
              <Field layout="inline" label="保存" hint="改的是全店规则，客户端下次读到设置就按新值执行。">
                <Button size="md" onClick={() => void saveClientTerms()} disabled={clientBusy}>
                  {clientBusy ? '保存中…' : '保存客户约定'}
                </Button>
              </Field>
              {clientErr ? <div className="alert danger">{clientErr}</div> : null}
              {clientMsg ? <div className="alert ok">{clientMsg}</div> : null}
            </div>
          </Card>

          <fieldset className="settings-fieldset-contents" disabled={!isOwner}>
          <Card collapsible open={openCards['studio-notice']} onToggle={() => toggleCard('studio-notice')} collapseKey="studio-notice" title="通知" desc="给客户发订阅消息；内容由小程序模板决定。">
            <div className="settings-fields">
              <div className="settings-check-line">
                <Checkbox
                  checked={notifyRetouch}
                  onChange={setNotifyRetouch}
                  label="试修图上传后通知客户"
                  hint="上传试修图后给客户发一条订阅消息。"
                />
              </div>
              <div className="settings-check-line">
                <Checkbox
                  checked={notifyDeliver}
                  onChange={setNotifyDeliver}
                  label="完单交付后通知客户"
                  hint="订单标记交付后给客户发一条订阅消息。"
                />
              </div>
            </div>
          </Card>

          <Card collapsible open={openCards['studio-templates']} onToggle={() => toggleCard('studio-templates')} collapseKey="studio-templates" title="常用时间模板" desc="排期页「套用模板」从这里取；模板只规定时段起止，不影响哪天接单。">
            {tpls.length === 0 ? (
              <Empty title="还没有模板" hint="按下面的规则存一个，之后排期时一键套用。" />
            ) : (
              <div className="tpl-list">
                {tpls.map((t) => (
                  <div className="tpl-row" key={t.id}>
                    <div>
                      <b>{t.name}</b>
                      <small>{t.windows.map((w) => `${w.start}-${w.end}`).join(' / ')}</small>
                    </div>
                    <Button size="md" variant="ghost" onClick={() => void removeTemplate(t.id)}>
                      移除模板
                    </Button>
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
                    <Button
                      size="md"
                      variant="ghost"
                      ariaLabel="移除这段时段"
                      onClick={() => setTplRows((rows) => rows.filter((_, j) => j !== i))}
                    >
                      移除时段
                    </Button>
                  </div>
                </div>
              ))}
            </div>
            <div className="settings-inline-actions">
              <Button
                size="md"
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
                添加时段
              </Button>
              <input
                className="input settings-tpl-name"
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                placeholder="模板名称，如：漫展默认三段"
              />
              <Button size="md" onClick={() => void addTemplate()} disabled={!tplName.trim() || tplBusy}>
                保存为模板
              </Button>
            </div>
          </Card>

          <Card collapsible open={openCards['studio-backup']} onToggle={() => toggleCard('studio-backup')} collapseKey="studio-backup" title="数据备份" desc="备份/恢复的是服务器上的业务数据；本机设置另在「我的设置」里。">
            <div className="settings-fields">
              <Field
                layout="inline"
                label="导出全部数据"
                hint={isOwner ? '一份 JSON（表结构 + 数据），不含照片本体。' : '只有店长能导出整店数据。'}
              >
                <Button size="md" onClick={() => void exportBackup()} disabled={!isOwner}>
                  导出全部数据
                </Button>
              </Field>
              <Field layout="inline" label="导入备份" hint="按主键覆盖，不合并；导入前会再确认一次。">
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
                <Button size="md" onClick={() => backupInputRef.current?.click()} disabled={!isOwner}>
                  选择备份文件…
                </Button>
              </Field>
              <Field
                layout="inline"
                label="备份说明"
              >
                <p className="ui-field-static">
                  备份 JSON 含表结构与数据，不含照片文件；恢复按主键覆盖。本机设置（壁纸/字体/桌面行为）不走这份备份，用「我的设置 → 本机数据」里的导出单独带走。
                </p>
              </Field>
            </div>
            {dataMsg ? <div className="alert ok">{dataMsg}</div> : null}
          </Card>
          </fieldset>

          {/* 邮件通知：放在 fieldset 外，摄影师也能看到当前状态（只读） */}
          <Card collapsible open={openCards['studio-mail']} onToggle={() => toggleCard('studio-mail')} collapseKey="studio-mail" title="邮件通知" desc="工作室用一个发件邮箱发信；每位摄影师在「员工与权限」里填收件邮箱（手机端「我的」也能自己改），有新订单就发一封过去。">
            <div className="settings-fields">
              <div className="settings-check-line">
                <Checkbox
                  checked={mailForm.enabled}
                  disabled={!isOwner}
                  onChange={(v) => setMailForm((f) => ({ ...f, enabled: v }))}
                  label="启用邮件通知"
                  hint="关掉后新订单不发邮件、也不挡下单，只记一条 mail_skipped 日志。"
                />
              </div>
              <Field layout="inline" label="SMTP 主机">
                <input
                  className="input"
                  value={mailForm.host}
                  disabled={!isOwner}
                  placeholder="smtp.qq.com"
                  onChange={(e) => setMailForm((f) => ({ ...f, host: e.target.value }))}
                />
              </Field>
              <Field layout="inline" label="端口" hint="SSL 一般 465；STARTTLS 一般 587。">
                <input
                  className="input settings-num"
                  type="number"
                  value={String(mailForm.port)}
                  disabled={!isOwner}
                  onChange={(e) => setMailForm((f) => ({ ...f, port: Number(e.target.value) }))}
                />
              </Field>
              <div className="settings-check-line">
                <Checkbox
                  checked={mailForm.secure}
                  disabled={!isOwner}
                  onChange={(v) => setMailForm((f) => ({ ...f, secure: v }))}
                  label="SSL/TLS 加密"
                  hint="465 端口一般要开；587 端口一般关（走 STARTTLS）。"
                />
              </div>
              <Field layout="inline" label="SMTP 账号">
                <input
                  className="input"
                  value={mailForm.user}
                  disabled={!isOwner}
                  placeholder="studio@example.com"
                  onChange={(e) => setMailForm((f) => ({ ...f, user: e.target.value }))}
                />
              </Field>
              <Field
                layout="inline"
                label="SMTP 密码 / 授权码"
                hint={mail?.hasPass ? '已保存，留空不修改。' : '还没保存过密码/授权码。'}
              >
                <input
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  value={mailForm.pass}
                  disabled={!isOwner}
                  placeholder={mail?.hasPass ? '已保存，留空不修改' : '邮箱授权码（不是登录密码）'}
                  onChange={(e) => setMailForm((f) => ({ ...f, pass: e.target.value }))}
                />
              </Field>
              <Field layout="inline" label="发件人名称">
                <input
                  className="input"
                  value={mailForm.fromName}
                  disabled={!isOwner}
                  placeholder="两小只摄影"
                  onChange={(e) => setMailForm((f) => ({ ...f, fromName: e.target.value }))}
                />
              </Field>
              <Field layout="inline" label="发件人地址" hint="留空则用 SMTP 账号本身；多数邮箱要求两者一致。">
                <input
                  className="input"
                  value={mailForm.from}
                  disabled={!isOwner}
                  placeholder="留空 = 用 SMTP 账号"
                  onChange={(e) => setMailForm((f) => ({ ...f, from: e.target.value }))}
                />
              </Field>
              {isOwner ? (
                <div className="settings-inline-actions">
                  <Button size="md" variant="primary" disabled={mailBusy} onClick={() => void saveMail()}>
                    {mailBusy ? '保存中…' : '保存邮件配置'}
                  </Button>
                  <Button
                    size="md"
                    disabled={testBusy || !mail?.hasPass}
                    onClick={() => void testMail()}
                  >
                    {testBusy ? '发送中…' : '测试发信'}
                  </Button>
                  <span className="field-hint">测试发信会弹窗问收件人；用的是已保存的配置，所以先保存再测。</span>
                </div>
              ) : (
                <p className="field-hint" style={{ margin: 0 }}>
                  邮件服务只有店长能配置。你的收件邮箱在「员工与权限」里由店长设置，也可以在手机端「我的 → 我的收件邮箱」自己改。
                </p>
              )}
              {mailErr ? <div className="alert danger">{mailErr}</div> : null}
              {mailMsg ? <div className="alert ok">{mailMsg}</div> : null}
            </div>
          </Card>
          </div>
        </div>

        <div className="settings-actions">
          <Button size="md" variant="primary" onClick={() => void saveStudio()} disabled={busy || !isOwner}>
            保存工作室设置
          </Button>
          {!isOwner ? <span className="field-hint">除「客户约定」外，这一组只有店长能改</span> : null}
        </div>
      </div>

      {/* ② 我的设置（只影响本机/本账号） */}
      <div className="settings-group">
        <SectionTitle title="我的设置" desc="只影响这台电脑与当前账号，换设备要重新设置。" />

        <Card collapsible open={openCards['me-appearance']} onToggle={() => toggleCard('me-appearance')} collapseKey="me-appearance" title="外观" desc="主题、字体与卡片形态；改了立刻生效，不需要保存。">
          <div className="settings-fields">
            <Field layout="inline" label="主题">
              <Segmented
                value={theme}
                options={[
                  { value: 'light', label: '浅色' },
                  { value: 'dark', label: '深色' },
                ]}
                onChange={(v) => setTheme(v === 'dark' ? 'dark' : 'light')}
                ariaLabel="主题"
              />
            </Field>
            <Field
              layout="inline"
              label="字体"
              hint={FONT_OPTIONS.find((f) => f.value === appearance.font)?.sample}
            >
              <Segmented
                value={appearance.font}
                options={FONT_OPTIONS.map((f) => ({ value: f.value, label: f.label }))}
                onChange={(v) => saveBackdrop({ font: v as FontChoice })}
                ariaLabel="字体"
              />
            </Field>
            <Field layout="inline" label="订单列表怎么展示" hint="只影响列表页的排版，不改数据。">
              <Segmented
                value={viewMode}
                options={VIEW_MODES.map(([value, label]) => ({ value, label }))}
                onChange={(v) => void patchLocalPref('viewMode', { ...(prefs.viewMode ?? {}), orders: v })}
                ariaLabel="订单列表怎么展示"
              />
            </Field>
            <div className="settings-check-line">
              <Checkbox
                checked={minimalCards}
                onChange={(v) => patchLocalPref('minimalCards', v)}
                label="极简模式"
                hint="去掉卡片底色，只留 1px 分隔线与圆角，像一篇长文档。"
              />
            </div>
          </div>
        </Card>

        <Card collapsible open={openCards['me-particle']} onToggle={() => toggleCard('me-particle')} collapseKey="me-particle" title="首页粒子" desc="工作台顶部「两小只摄影」的粒子字；改完立刻生效，不需要保存。">
          <div className="settings-fields">
            <Field
              layout="inline"
              label="显示文字"
              htmlFor="settings-particle-text"
              hint={`最多 12 字，超出截断；留空用默认「两小只摄影」。（${Array.from(particleText).length}/12）`}
            >
              <input
                id="settings-particle-text"
                className="input"
                value={particleText}
                maxLength={12}
                placeholder="两小只摄影"
                onChange={(e) => patchParticle({ text: Array.from(e.target.value).slice(0, 12).join('') })}
              />
            </Field>
            <Field layout="inline" label="配色">
              <Segmented
                value={particleColors}
                options={[
                  { value: 'rainbow', label: '全彩色' },
                  { value: 'primary', label: '单色（主色）' },
                  { value: 'mono', label: '黑白' },
                ]}
                onChange={(v) => patchParticle({ colors: v as ParticleMode })}
                ariaLabel="粒子配色"
              />
            </Field>
            <Field
              layout="inline"
              label="粒子数量"
              hint={
                particleCount < 800
                  ? '数量少会看不清字，建议 1500 以上。'
                  : '300–3000；数量越多字越清楚，也越吃性能。'
              }
            >
              <div className="settings-range">
                <input
                  type="range"
                  className="wp-range"
                  min={300}
                  max={3000}
                  step={100}
                  value={particleCount}
                  onChange={(e) => patchParticle({ count: Number(e.target.value) })}
                  aria-label="粒子数量"
                />
                <span className="settings-val">{particleCount}</span>
              </div>
            </Field>
          </div>
          <div className="settings-particle-preview">
            <ParticleTitle text={particleText || '两小只摄影'} colors={particleColors} count={particleCount} />
          </div>
        </Card>

        <Card collapsible open={openCards['me-backdrop']} onToggle={() => toggleCard('me-backdrop')} collapseKey="me-backdrop" title="背景与壁纸" desc="只影响你这台电脑的观感；壁纸文件只在本次打开期间有效，观感参数存到账号里。">
          <BackdropSettings />
        </Card>

        <Card collapsible open={openCards['me-window']} onToggle={() => toggleCard('me-window')} collapseKey="me-window" title="窗口与启动" desc="本机行为，换设备要重新设置。">
          <div className="settings-fields">
            <Field
              layout="inline"
              label="关闭主窗口时"
              hint="最小化到托盘后，点托盘图标可以再打开。"
              error={closeToTrayErr || undefined}
            >
              <Segmented
                value={closeToTray ? 'tray' : 'quit'}
                options={[
                  { value: 'tray', label: '最小化到托盘' },
                  { value: 'quit', label: '直接退出' },
                ]}
                onChange={(v) => void chooseCloseBehavior(v === 'tray')}
                ariaLabel="关闭主窗口时"
              />
            </Field>
            <div className="settings-check-line">
              <Checkbox
                checked={autostart ?? false}
                disabled={autostart === null || autostartBusy}
                onChange={(v) => void toggleAutostart(v)}
                label="开机自动启动"
                hint={
                  autostart === null
                    ? '只在桌面版里可设置（浏览器预览没有这一项）。'
                    : '写进本机自启动项（Windows 注册表 Run），换设备要重新勾。'
                }
              />
              {autostartErr ? <div className="ui-field-error">{autostartErr}</div> : null}
            </div>
            <div className="settings-check-line">
              <Checkbox
                checked={gpu ?? false}
                disabled={gpu === null}
                onChange={(v) => void toggleGpu(v)}
                label="GPU 加速"
                hint={
                  gpu === null
                    ? '只在桌面版里可设置（浏览器预览没有这一项）。'
                    : '用于动态壁纸；关掉可兼容老显卡 / 排查画面问题。改动写入本机 gpu.json，重启软件后生效。'
                }
              />
              {gpuMsg ? <div className="ui-field-error">{gpuMsg}</div> : null}
            </div>
          </div>
        </Card>

        <Card collapsible open={openCards['me-data']} onToggle={() => toggleCard('me-data')} collapseKey="me-data" title="本机数据" desc="只在这台电脑上，换设备要自己带过去。">
          <div className="settings-fields">
            <Field layout="inline" label="清除本机缓存" hint="只清本机登录态与设置，服务器上的订单/数据都不动（会退出登录）。">
              <Button size="md" variant="ghost" onClick={() => clearLocalCache()}>
                清除本机缓存
              </Button>
            </Field>
            <Field layout="inline" label="本机设置" hint="壁纸/字体/桌面行为等；换设备要自己带过去。">
              <Button size="md" onClick={() => exportPrefs()}>
                导出本机设置
              </Button>
              <Button size="md" onClick={() => void importPrefs()}>
                导入本机设置
              </Button>
            </Field>
            <Field layout="inline" label="设备收益怎么算" hint="只影响统计页的口径，不改账目。">
              <Segmented
                value={costMethod}
                options={COST_METHODS.map(([value, label]) => ({ value, label }))}
                onChange={(v) => patchLocalPref('costMethod', v)}
                ariaLabel="设备收益怎么算"
              />
            </Field>
            <div className="settings-check-line">
              <Checkbox
                checked={autopublish}
                onChange={(v) => patchLocalPref('autopublish', v)}
                label="小程序内容改完自动发布"
                hint="不勾 = 先存草稿，手动点发布。"
              />
            </div>
          </div>
          {dataMsg ? <div className="alert ok">{dataMsg}</div> : null}
        </Card>
      </div>

      {/* ③ PS / LR 插件（本机桥 + 安装） */}
      <div className="settings-group">
        <SectionTitle
          title="PS / LR 插件"
          desc="Lightroom Classic 插件只和本机 127.0.0.1 的桥通信，由桌面端代它连服务器；插件本身不联网、不保存密码。"
        />
        <Card collapsible open={openCards['plugins']} onToggle={() => toggleCard('plugins')} collapseKey="plugins" title="插件与本地桥">
          <div className="settings-fields">
            <Field
              layout="inline"
              label="本地桥"
              hint="桌面端开着就自动在 17321~17329 里挑一个空闲端口。"
            >
              <p className="ui-field-static">
                {bridge
                  ? bridge.running
                    ? `运行中：127.0.0.1:${bridge.port ?? '?'}${bridge.hasToken ? '' : '（还没拿到登录凭证，重新登录一次即可）'}`
                    : `没有运行：17321~17329 可能都被占用，重启桌面端试试。${bridge.hasToken ? '' : '当前也没有登录凭证。'}`
                  : bridgeErr
                    ? `读取失败：${bridgeErr}`
                    : isDesktopApp()
                      ? '正在读取…'
                      : '浏览器预览里没有本地桥，请在桌面端查看。'}
              </p>
              <Button size="md" variant="ghost" onClick={() => void refreshBridge()}>
                刷新状态
              </Button>
            </Field>
            <Field
              layout="inline"
              label="桥接端口"
              hint="Photoshop 面板与 Lightroom 插件都按 17321–17329 从第一个开始探测；装好后先看这里是不是「运行中」。"
            >
              <p className="ui-field-static">
                {bridgeDiag
                  ? `端口范围 ${bridgeDiag.portRange.first}–${bridgeDiag.portRange.last} · 当前 ${
                      bridgeDiag.running ? `127.0.0.1:${bridgeDiag.port ?? '?'}` : '未运行'
                    }`
                  : isDesktopApp()
                    ? '正在读取…'
                    : '浏览器预览里没有本地桥'}
              </p>
              <Button size="md" variant="ghost" onClick={() => void copyPluginDiag()} disabled={!bridgeDiag}>
                复制诊断信息
              </Button>
            </Field>
            <Field
              layout="inline"
              label="当前通道"
              hint="http = 面板直接打 127.0.0.1:17321–17329；file = Photoshop 拦了本地 http 时改走 %LOCALAPPDATA%\\QTNA\\bridge 文件桥（不依赖网络权限）。"
            >
              <p className="ui-field-static">
                {bridgeDiag
                  ? `${bridgeDiag.channel === 'file' ? 'file（文件桥）' : 'http（本地 127.0.0.1）'}${
                      bridgeDiag.lastFileRoundtripMs != null
                        ? ` · 上次往返 ${bridgeDiag.lastFileRoundtripMs}ms`
                        : ''
                    }${bridgeDiag.fileBridgeDir ? ` · 目录 ${bridgeDiag.fileBridgeDir}` : ''}`
                  : isDesktopApp()
                    ? '正在读取…'
                    : '浏览器预览里没有本地桥'}
              </p>
            </Field>
            <Field
              layout="inline"
              label="最近插件调用"
              hint="来源头 X-Qtna-Client 为 lr / ps；下面是最近 10 条请求（来源 / 路径 / 状态 / 耗时），出问题时把诊断文本一起发来。"
            >
              <p className="ui-field-static">
                {bridgeDiag?.lastSeen
                  ? `${bridgeDiag.lastSeen.client === 'ps' ? 'Photoshop 面板' : bridgeDiag.lastSeen.client === 'lr' ? 'Lightroom 插件' : '未知来源'} · ${bridgeDiag.lastSeen.agoSecs} 秒前`
                  : '还没有插件来调用过'}
              </p>
            </Field>
            {bridgeDiag && bridgeDiag.calls.length ? (
              <div className="settings-fields">
                {bridgeDiag.calls.map((c, i) => (
                  <p className="ui-field-hint" key={`${c.atMs}-${i}`} style={{ margin: 0 }}>
                    {new Date(c.atMs).toLocaleTimeString('zh-CN', { hour12: false })} ·{' '}
                    {c.client === 'ps' ? 'ps' : c.client === 'lr' ? 'lr' : 'unknown'} · {c.method} {c.path} ·{' '}
                    {c.status} · {c.ms}ms
                  </p>
                ))}
              </div>
            ) : null}
            <Field layout="inline" label="插件目录" hint="「文档」下这一份是安装源；LrC 里要把它添加进插件管理器。">
              <p className="ui-field-static">{bridge?.pluginDir || '文档/qtna-bridge.lrplugin'}</p>
              <Button size="md" variant="ghost" onClick={() => void openPluginFolder()} disabled={!isDesktopApp()}>
                打开插件目录
              </Button>
            </Field>
            <Field layout="inline" label="安装 LrC 插件" hint="选一个目录复制一份 .lrplugin；乱选目录不影响，删掉即可。">
              <Button size="md" onClick={() => void installToPickedDir()} disabled={!isDesktopApp() || pluginBusy}>
                选择目录并安装
              </Button>
              <Button
                size="md"
                variant="ghost"
                onClick={() => void installToDocuments()}
                disabled={!isDesktopApp() || pluginBusy}
              >
                装到「文档」
              </Button>
            </Field>
          </div>
          {pluginMsg ? <p className="ui-field-hint">{pluginMsg}</p> : null}
        </Card>
      </div>
    </div>
  )
}
