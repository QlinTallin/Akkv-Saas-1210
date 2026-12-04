import { useEffect, useState } from 'react'
import { useAuth } from '../auth'
import { ApiError, api, getToken, type ScheduleTemplate, type Settings, type UserPrefs } from '../api'
import { Button, Card, Field } from '../ui'
import { useTheme } from '../theme'
import { clearLocalCache, allPrefs, exportPrefs, getPref, importPrefs, setPref } from '../lib/prefs'
import {
  getAutostartEnabled,
  setAutostartEnabled,
  syncCloseToTray,
} from '../lib/desktop'
import { BackdropSettings } from '../components/BackdropSettings'
import { saveBackdrop, useAppearance, type FontChoice } from '../components/Backdrop'

const FONT_OPTIONS: { value: FontChoice; label: string; sample: string }[] = [
  { value: 'system', label: '系统默认', sample: '0.3.0 原样，不换字' },
  { value: 'harmony', label: 'HarmonyOS Sans', sample: '华为，免费商用；没装自动回退' },
  { value: 'sourcehan', label: '思源黑体', sample: 'Source Han Sans，OFL；没装自动回退' },
]

type TauriCore = { invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> }

/** 桌面版才有 window.__TAURI__（withGlobalTauri 打开）；浏览器预览里返回 null */
function tauriCore(): TauriCore | null {
  const w = window as unknown as { __TAURI__?: { core?: TauriCore } }
  return w.__TAURI__?.core ?? null
}

/**
 * 设置页：分两层摆，别混。
 *
 *  工作室设置 —— 改了影响全店（门店信息、营业规则、排期规则、通知、备份），只有店长能改。
 *  我的设置   —— 只影响我自己这台电脑/这个账号（外观、订单表展示、设备口径、发布习惯）。
 *
 * 为什么分两层：摄影师的个性化设置会越加越多（他是干活的人，不是管理员），
 * 这些不能跟"全店营业时间"混在一个列表里，否则一改就怕是改到别人。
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

  // 工作室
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
      .catch(() => setMsg('读不到工作室设置'))

    void api.prefs().then((r) => setPrefs(r.payload ?? {})).catch(() => undefined)
  }, [])

  async function saveStudio() {
    setBusy(true)
    setMsg('')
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
          notice,
          notifyRetouch: notifyRetouch ? '1' : '0',
          notifyDeliver: notifyDeliver ? '1' : '0',
        },
      } as unknown as Partial<Settings>)
      setMsg('工作室设置已保存，客户端下次打开即生效')
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  async function savePrefs(patch: UserPrefs) {
    // 用整份缓存合并：壁纸等 setPref 写过的东西不能被这里覆盖掉
    const next = { ...allPrefs(), ...patch }
    setPrefs(next)
    try {
      await api.savePrefs(next)
      setMsg('已保存到你的账号（换电脑也一样）')
    } catch {
      setMsg('保存失败')
    }
  }

  const viewMode = prefs.viewMode?.orders ?? 'table'
  const costMethod = String(prefs.costMethod ?? 'times')

  return (
    <>
      <h1 className="page-title">设置</h1>
      <p className="page-sub">上面是工作室的（影响全店），下面是你自己的（只影响你）。</p>
      {msg ? <div className="alert ok">{msg}</div> : null}

      <div className="group-title">工作室设置{isOwner ? '' : '（只有店长能改，这里只读）'}</div>

        <Card>
          <div className="card-title">排期规则</div>
          <p className="field-hint" style={{ marginTop: 0 }}>
            时长决定客户能选哪些时段：一档 120 分钟，一天 9 小时就只放得下 3 档。
          </p>
          <div className="row">
            <Field label="营业时间" value={hours} onChange={setHours} placeholder="09:00-19:00" />
            <Field label="定金比例（%）" type="number" value={String(deposit)} onChange={(v) => setDeposit(Number(v))} />
          </div>
          <div className="row">
            <Field label="默认拍摄时长（分钟）" type="number" value={String(duration)} onChange={(v) => setDuration(Number(v))} />
            <Field label="最短可售时长（分钟）" type="number" value={String(minSellable)} onChange={(v) => setMinSellable(Number(v))} />
          </div>
          <div className="field">
            <span className="field-label">固定闭店日</span>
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
          </div>
        </Card>

      <Card>
        <div className="card-title">通知</div>
        <label className="perm-item" style={{ gap: 8 }}>
          <input type="checkbox" checked={notifyRetouch} onChange={(e) => setNotifyRetouch(e.target.checked)} />
          试修图上传后给客户发订阅消息
        </label>
        <label className="perm-item" style={{ gap: 8 }}>
          <input type="checkbox" checked={notifyDeliver} onChange={(e) => setNotifyDeliver(e.target.checked)} />
          完单交付后给客户发订阅消息
        </label>
      </Card>

      {isOwner ? (
        <Card>
          <div className="card-title">数据备份</div>
          <p className="field-hint" style={{ marginTop: 0 }}>
            导出的是一份 JSON（表结构 + 数据），不含照片本体。导入按主键覆盖，不合并。
          </p>
          <div className="row">
            <a className="btn" href="/api/admin/backup/export" onClick={(e) => {
              e.preventDefault()
              void (async () => {
                const r = await fetch('/api/admin/backup/export', { headers: { Authorization: `Bearer ${getToken()}` } })
                const blob = await r.blob()
                const a = document.createElement('a')
                a.href = URL.createObjectURL(blob)
                a.download = `fastapp-backup-${new Date().toISOString().slice(0, 10)}.json`
                a.click()
              })()
            }}>导出全部数据</a>
            <Button onClick={() => clearLocalCache()}>清除本机缓存</Button>
          </div>
        </Card>
      ) : null}

    <Card>
        <div className="card-title">常用时间模板</div>
        <p className="field-hint" style={{ marginTop: 0 }}>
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
        <div className="field">
          <span className="field-label">新模板的时段（数量填 0 = 排了不接单）</span>
          <div className="win-list">
            {tplRows.map((r, i) => (
              <div className="win-row" key={i}>
                <input className="input sm" type="time" value={r.start} onChange={(e) => patchTplRow(i, { start: e.target.value })} />
                <span className="win-dash">–</span>
                <input className="input sm" type="time" value={r.end} onChange={(e) => patchTplRow(i, { end: e.target.value })} />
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
                  <button className="win-del" onClick={() => setTplRows((rows) => rows.filter((_, j) => j !== i))} aria-label="删除这段">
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
            <Field label="模板名称" value={tplName} onChange={setTplName} placeholder="如：漫展默认三段" />
            <Button variant="primary" onClick={() => void addTemplate()} disabled={!tplName.trim() || tplBusy}>
              保存为模板
            </Button>
          </div>
        </div>
      </Card>

      <Card>
        <div className="row">
          <Button onClick={() => void saveStudio()} disabled={busy || !isOwner}>
            保存工作室设置
          </Button>
          {!isOwner ? <span className="field-hint">只有店长能改这一组</span> : null}
        </div>
      </Card>

      <div className="group-title">我的设置（只影响你这个账号）</div>

      <Card>
        <div className="card-title">外观</div>
        <div className="row">
          <Button variant={theme === 'light' ? 'primary' : undefined} onClick={() => setTheme('light')}>浅色</Button>
          <Button variant={theme === 'dark' ? 'primary' : undefined} onClick={() => setTheme('dark')}>深色</Button>
        </div>
        <div className="field" style={{ marginTop: 12 }}>
          <span className="field-label">字体</span>
          <div className="row wrap" style={{ gap: 8 }}>
            {FONT_OPTIONS.map((f) => (
              <Button
                key={f.value}
                variant={appearance.font === f.value ? 'primary' : undefined}
                onClick={() => saveBackdrop({ font: f.value })}
              >
                {f.label}
              </Button>
            ))}
          </div>
          <span className="field-hint">
            {FONT_OPTIONS.find((f) => f.value === appearance.font)?.sample}。HarmonyOS Sans 与思源黑体都是免费商用字体；
            不下载字体文件，本机没装时自动回退系统字体。
          </span>
        </div>
      </Card>

      <BackdropSettings />

      <Card>
        <div className="card-title">订单列表怎么展示</div>
        <div className="row">
          {[
            ['table', '表格'],
            ['card', '卡片'],
            ['day', '按天'],
          ].map(([v, label]) => (
            <Button
              key={v}
              variant={viewMode === v ? 'primary' : undefined}
              onClick={() => void savePrefs({ viewMode: { ...(prefs.viewMode ?? {}), orders: v } })}
            >
              {label}
            </Button>
          ))}
        </div>
      </Card>

      <Card>
        <div className="card-title">设备收益怎么算</div>
        <div className="row">
          {[
            ['times', '按出场次数'],
            ['value', '按购入价'],
            ['duration', '按角色时长'],
          ].map(([v, label]) => (
            <Button
              key={v}
              variant={costMethod === v ? 'primary' : undefined}
              onClick={() => void savePrefs({ costMethod: v })}
            >
              {label}
            </Button>
          ))}
        </div>
      </Card>

      <Card>
        <div className="card-title">发布与预览</div>
        <label className="perm-item" style={{ gap: 8 }}>
          <input
            type="checkbox"
            defaultChecked={getPref('autopublish', false)}
            onChange={(e) => setPref('autopublish', e.target.checked)}
          />
          小程序内容改完自动发布（不勾＝先存草稿，手动点发布）
        </label>
      </Card>

      <Card>
        <div className="card-title">桌面行为</div>
        <label className="perm-item" style={{ gap: 8 }}>
          <input
            type="checkbox"
            checked={autostart ?? false}
            disabled={autostart === null || autostartBusy}
            onChange={(e) => void toggleAutostart(e.target.checked)}
          />
          开机自动启动（登录电脑后自动打开工作台）
        </label>
        <span className="field-hint">
          {autostart === null
            ? '只在桌面版里可设置（浏览器预览没有这一项）。'
            : '写进本机自启动项（Windows 注册表 Run），换设备要重新勾。'}
        </span>
        {autostartErr ? <span className="warn-hint">{autostartErr}</span> : null}

        <div className="field-label" style={{ marginTop: 14 }}>
          关闭主窗口时
        </div>
        <label className="perm-item" style={{ gap: 8 }}>
          <input
            type="radio"
            name="close-behavior"
            checked={closeToTray}
            onChange={() => void chooseCloseBehavior(true)}
          />
          最小化到系统托盘（点托盘图标可以再打开）
        </label>
        <label className="perm-item" style={{ gap: 8 }}>
          <input
            type="radio"
            name="close-behavior"
            checked={!closeToTray}
            onChange={() => void chooseCloseBehavior(false)}
          />
          直接退出程序（关闭窗口就结束进程）
        </label>
        {closeToTrayErr ? <span className="warn-hint">{closeToTrayErr}</span> : null}
      </Card>

      <Card>
        <div className="card-title">本机设置</div>
        <p className="field-hint" style={{ marginTop: 0 }}>
          这两个文件只在这台电脑上，换设备要自己带过去。
        </p>
        <label className="perm-item" style={{ gap: 8 }}>
          <input
            type="checkbox"
            checked={gpu ?? false}
            disabled={gpu === null}
            onChange={(e) => void toggleGpu(e.target.checked)}
          />
          GPU 加速（用于动态壁纸；关掉可兼容老显卡 / 排查画面问题）
        </label>
        <span className="field-hint">
          {gpu === null
            ? '只在桌面版里可设置（浏览器预览没有这一项）。'
            : '改动写入本机 gpu.json，需要重启软件后才生效。'}
        </span>
        {gpuMsg ? <span className="gpu-hint">{gpuMsg}</span> : null}
        <div className="row">
          <Button onClick={() => exportPrefs()}>导出本机设置</Button>
          <Button onClick={() => void importPrefs()}>导入本机设置</Button>
        </div>
      </Card>
    </>
  )
}
