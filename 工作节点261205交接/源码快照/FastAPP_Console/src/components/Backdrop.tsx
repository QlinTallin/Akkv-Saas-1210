/**
 * 背景壁纸层：拆解 `dsh-plugin-wallpaper-engine` 后，**Web 层可复用**的那部分。
 *
 * 复用了它三个结论（不是它的代码）：
 *   1. 分层：一层固定在最底下的背景层 + 一层黑色 scrim，UI 在它们之上；
 *   2. 不变量：背景容器必须垫实底（纯黑），否则玻璃的 `backdrop-filter` 在透明
 *      backdrop 上静默失效 —— 媒体叶子只做透明度/滤镜，不做容器透明；
 *   3. 开关：壁纸关闭时这几条玻璃规则**一条都不匹配**（根节点没有 data-backdrop），
 *      默认观感完全不被动过。
 *
 * 0.3.0 接入了本机 Wallpaper Engine 库：
 *   - video：直接用 Tauri asset URL 喂 `<video>`；
 *   - web：`<iframe>` 铺满（只加载扫描出来的本机 index.html，不加载网络地址）；
 *   - scene：用 vendor/webwallgl 的渲染器 iframe 真渲染 scene.pkg。渲染失败（或
 *     scene.json 这种需要完整引擎的项目）会**明说**「场景类暂不支持（需要完整引擎）」，
 *     不会偷偷拿默认壁纸假装成功。
 *
 * 文件选择只活在**当前会话**：`URL.createObjectURL` 出来的地址关掉窗口就没了，
 * 所以设置里只存文件名用于提示，不假装持久化。Steam 壁纸相反：存的是绝对路径，
 * 可以跨会话，但换电脑就失效。
 *
 * 0.4.0：
 *   - 「液态玻璃」叠层（媒体 → scrim → 液态玻璃 → 高光遮罩），强度可调；
 *   - 观感参数（不透明度 / 液态玻璃 / 字体 / 模糊 / 暗化 / 玻璃浓度）
 *     统一存 `user_prefs.settings.appearance`，媒体选择仍存 `user_prefs.backdrop`；
 *     0.3.0 存在 backdrop 里的 blur/dim/glass 仍能读（迁移兜底）。
 *
 * 0.5.1：
 *   - 删掉「文字对比度」（不再用文字投影/白纱提可读性），可读性只靠
 *     玻璃不透明度（--glass-alpha）与 scrim（--bd-dim）；
 *   - 新增「极简模式」（prefs.minimalCards）：卡片去底色，正文落在一张
 *     半透明纸面上；此时 scrim 自动加深到 ≥0.35，玻璃面也保底 0.72。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { getPref, setPref, usePrefs } from '../lib/prefs'
import { convertFileSrc, fileServerBase, fileUrl, useFileServer, type WallpaperPick } from '../lib/wallpaper'

export type BackdropKind = 'none' | 'image' | 'video' | 'color' | 'steam'

/** 字体三档：系统默认 / 华为 HarmonyOS Sans / 思源黑体 Source Han Sans（后两个免费商用） */
export type FontChoice = 'system' | 'harmony' | 'sourcehan'

/**
 * 0.4.0 观感参数 —— 全部存 `user_prefs.settings.appearance`。
 * 和"选了哪张壁纸"（`user_prefs.backdrop`）分开存，互不覆盖。
 */
export interface AppearanceConfig {
  /** 壁纸层不透明度 0–100：100 = 原样；调低壁纸更透（露出更深的底色） */
  opacity: number
  /** 液态玻璃强度 0–100：轻微模糊 + 饱和度提升 + 极淡高光 */
  liquid: number
  /** 字体 */
  font: FontChoice
  /** 玻璃 backdrop-filter 的模糊半径（px） */
  blur: number
  /** 背景 scrim 暗度（0–1）：0.5.1 起是唯一的"背景压暗"手段 */
  dim: number
  /** 玻璃面不透明度（0–1，越大越实）：0.5.1 起是唯一的"面板托底"手段 */
  glass: number
}

export const APPEARANCE_DEFAULT: AppearanceConfig = {
  opacity: 100,
  liquid: 30,
  font: 'system',
  blur: 16,
  dim: 0.25,
  glass: 0.62,
}

export interface BackdropConfig extends AppearanceConfig {
  kind: BackdropKind
  /** 纯色背景（kind = 'color' 时用） */
  color: string
  /** 选中的文件名，仅用于在设置里显示"上次选的是哪个文件" */
  name: string
  /** Wallpaper Engine 选中的壁纸（kind = 'steam' 时用；存绝对路径，跨会话有效） */
  steam: WallpaperPick | null
}

export const BACKDROP_DEFAULT: BackdropConfig = {
  ...APPEARANCE_DEFAULT,
  kind: 'none',
  color: '#4f628f', // token-exempt: 默认壁纸底色（BackdropConfig 默认值，壁纸/画布色板，见规范 §1 壁纸色板）
  name: '',
  steam: null,
}

/** 媒体选择存这个 key；观感参数存 settings.appearance */
const KEY = 'backdrop'
const SETTINGS_KEY = 'settings'
/** 这些字段改成写 settings.appearance，其余（kind/color/name/steam）仍写 backdrop */
const TUNE_KEYS = new Set(['blur', 'dim', 'glass', 'opacity', 'liquid', 'font'])

function num(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

const PICK_TYPES = ['video', 'web', 'scene', 'image', 'application'] as const

/** 校验 prefs 里存下来的壁纸选择：坏字段 / 老版本数据一律当成没选 */
function readPick(raw: unknown): WallpaperPick | null {
  const o = (raw && typeof raw === 'object' ? raw : null) as Record<string, unknown> | null
  if (!o) return null
  const type = typeof o.type === 'string' && (PICK_TYPES as readonly string[]).includes(o.type) ? o.type : ''
  if (!type) return null
  const dir = typeof o.dir === 'string' ? o.dir : ''
  const file = typeof o.file === 'string' ? o.file : ''
  if (!dir || !file) return null
  return {
    dir,
    file,
    type: type as WallpaperPick['type'],
    title: typeof o.title === 'string' ? o.title.slice(0, 200) : '',
    preview: typeof o.preview === 'string' ? o.preview : '',
    workshopid: typeof o.workshopid === 'string' ? o.workshopid : '',
    size: Number.isFinite(Number(o.size)) ? Number(o.size) : 0,
  }
}

/** 读 `settings.appearance` 里已存的字段（没存的留空，交给调用方兜底） */
function readAppearanceFields(raw: unknown): Partial<AppearanceConfig> {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const a = (s.appearance && typeof s.appearance === 'object' ? s.appearance : {}) as Record<string, unknown>
  const out: Partial<AppearanceConfig> = {}
  if (a.opacity !== undefined) out.opacity = Math.round(num(a.opacity, 0, 100, APPEARANCE_DEFAULT.opacity))
  if (a.liquid !== undefined) out.liquid = Math.round(num(a.liquid, 0, 100, APPEARANCE_DEFAULT.liquid))
  if (a.font === 'system' || a.font === 'harmony' || a.font === 'sourcehan') out.font = a.font
  if (a.blur !== undefined) out.blur = Math.round(num(a.blur, 0, 40, APPEARANCE_DEFAULT.blur))
  if (a.dim !== undefined) out.dim = num(a.dim, 0, 0.8, APPEARANCE_DEFAULT.dim)
  if (a.glass !== undefined) out.glass = num(a.glass, 0.4, 1, APPEARANCE_DEFAULT.glass)
  return out
}

/**
 * 把 prefs 里那个自由 JSON 读成配置。
 * 手改过 / 老版本写坏的字段一律回默认值，不让一个坏字段把整页背景搞崩。
 * `rawSettings` 是 `user_prefs.settings`：0.4.0 的观感参数优先，缺字段时回落到
 * 0.3.0 存在 `backdrop` 里的 blur/dim/glass。
 */
export function readBackdrop(raw: unknown, rawSettings?: unknown): BackdropConfig {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const kind =
    o.kind === 'image' || o.kind === 'video' || o.kind === 'color' || o.kind === 'steam' ? o.kind : 'none'
  // 0.4.0 存在 settings.appearance 里；缺的字段回落到 0.3.0 存在 backdrop 里的旧值
  const app = readAppearanceFields(rawSettings)
  return {
    opacity: app.opacity ?? APPEARANCE_DEFAULT.opacity,
    liquid: app.liquid ?? APPEARANCE_DEFAULT.liquid,
    font: app.font ?? APPEARANCE_DEFAULT.font,
    blur: app.blur ?? Math.round(num(o.blur, 0, 40, BACKDROP_DEFAULT.blur)),
    dim: app.dim ?? num(o.dim, 0, 0.8, BACKDROP_DEFAULT.dim),
    glass: app.glass ?? num(o.glass, 0.4, 1, BACKDROP_DEFAULT.glass),
    kind,
    color: typeof o.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(o.color) ? o.color : BACKDROP_DEFAULT.color,
    name: typeof o.name === 'string' ? o.name.slice(0, 120) : '',
    steam: readPick(o.steam),
  }
}

/**
 * 写回 prefs（走 lib/prefs 的防抖 + 本地缓存 + 服务端同步）。
 * 媒体字段 → `backdrop`；观感字段 → `settings.appearance`（保留 settings 里的其它字段）。
 */
export function saveBackdrop(patch: Partial<BackdropConfig>): void {
  const media: Record<string, unknown> = {}
  const tune: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(patch)) {
    if (TUNE_KEYS.has(k)) tune[k] = v
    else media[k] = v
  }
  if (Object.keys(media).length > 0) {
    const cur = (getPref<Record<string, unknown>>(KEY, {}) ?? {}) as Record<string, unknown>
    setPref(KEY, { ...cur, ...media })
  }
  if (Object.keys(tune).length > 0) {
    const cur = (getPref<Record<string, unknown>>(SETTINGS_KEY, {}) ?? {}) as Record<string, unknown>
    const app = (cur.appearance && typeof cur.appearance === 'object' ? cur.appearance : {}) as Record<string, unknown>
    setPref(SETTINGS_KEY, { ...cur, appearance: { ...app, ...tune } })
  }
}

/** 当前配置（订阅 lib/prefs 的模块级缓存） */
export function useBackdrop(): BackdropConfig {
  const { prefs } = usePrefs()
  return readBackdrop(prefs[KEY], prefs[SETTINGS_KEY])
}

/** 只要观感参数（设置页字体三档等用到），不含媒体选择 */
export function useAppearance(): AppearanceConfig {
  const cfg = useBackdrop()
  return {
    opacity: cfg.opacity,
    liquid: cfg.liquid,
    font: cfg.font,
    blur: cfg.blur,
    dim: cfg.dim,
    glass: cfg.glass,
  }
}

/**
 * 字体落到 `<html data-font>`，CSS 里的 `--font-ui` 跟着切。
 * 'system' 时删掉属性 —— 默认态的 computed font 与 0.3.0 完全一致。
 */
export function applyFont(font: FontChoice): void {
  const root = document.documentElement
  if (font === 'system') delete root.dataset.font
  else root.dataset.font = font
}

// ── 本次会话的文件地址 ────────────────────────────────────────────────
// 不进 prefs：object URL 无法跨会话，也不该同步到服务器。
let objectUrl: string | null = null
const fileSubs = new Set<() => void>()

function emitFile(): void {
  for (const fn of fileSubs) fn()
}

function subscribeFile(fn: () => void): () => void {
  fileSubs.add(fn)
  return () => fileSubs.delete(fn)
}

/** 当前会话里选中的背景文件地址（重开窗口后为 null） */
export function useBackdropFile(): string | null {
  return useSyncExternalStore(subscribeFile, () => objectUrl)
}

/** 选了一个文件：建 object URL → 按 MIME 决定 image/video → 只把文件名写进 prefs */
export function putBackdropFile(file: File): void {
  if (objectUrl) URL.revokeObjectURL(objectUrl)
  objectUrl = URL.createObjectURL(file)
  const kind: BackdropKind = file.type.startsWith('video/') ? 'video' : 'image'
  saveBackdrop({ kind, name: file.name })
  emitFile()
}

/** 清掉当前会话的文件（重选时先调，避免旧 URL 泄漏） */
export function clearBackdropFile(): void {
  if (objectUrl) URL.revokeObjectURL(objectUrl)
  objectUrl = null
  emitFile()
}

// ── 场景渲染支持状态 ──────────────────────────────────────────────────
// 第一次真的装一张 scene.pkg 才知道行不行；这个状态给设置页列表标「暂不支持」。
export type SceneSupport = 'unknown' | 'ok' | 'failed'

let sceneSupport: SceneSupport = 'unknown'
const sceneSubs = new Set<() => void>()

export function setSceneSupport(v: SceneSupport): void {
  if (sceneSupport === v) return
  sceneSupport = v
  for (const fn of sceneSubs) fn()
}

export function useSceneSupport(): SceneSupport {
  return useSyncExternalStore(
    (fn) => {
      sceneSubs.add(fn)
      return () => sceneSubs.delete(fn)
    },
    () => sceneSupport,
  )
}

/** 用 vendored 渲染器加载一张 scene.pkg；30 秒内没出帧就判失败并如实上报 */
function SceneWallpaper({ pick }: { pick: WallpaperPick }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [failed, setFailed] = useState(false)
  // 渲染器把 `mediaBase/src` 当成项目目录：先 fetch project.json，再按里面的 file 读
  // scene.pkg。所以 src 传壁纸项目绝对目录，由本地只读文件服务读盘。
  const base = fileServerBase()

  const src = base
    ? `/vendor/webwallgl/index.html?type=scene&muted=true&sceneFps=30&mediaBase=${encodeURIComponent(base)}&src=${encodeURIComponent(pick.dir)}`
    : ''

  useEffect(() => {
    if (!src) {
      setFailed(true)
      setSceneSupport('failed')
      return
    }
    let stopped = false
    const started = Date.now()
    const timer = window.setInterval(() => {
      if (stopped) return
      const w = ref.current?.contentWindow as (Window & {
        __wpStats?: { frame?: () => { running?: boolean; fps?: number } }
      }) | null
      if (!w) return
      let fallback = false
      try {
        fallback = !!w.document.querySelector('iframe.we-fallback')
      } catch {
        // 跨域读不到：说明 iframe 不是同源（正常不会发生），继续等超时
      }
      if (fallback) {
        stopped = true
        window.clearInterval(timer)
        setFailed(true)
        setSceneSupport('failed')
        return
      }
      try {
        const stats = w.__wpStats?.frame?.()
        if (stats && stats.running) {
          stopped = true
          window.clearInterval(timer)
          setSceneSupport('ok')
        }
      } catch {
        /* 还没初始化好 */
      }
      if (Date.now() - started > 32000 && !stopped) {
        stopped = true
        window.clearInterval(timer)
        setFailed(true)
        setSceneSupport('failed')
      }
    }, 700)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [src])

  if (failed) {
    return (
      <div className="backdrop-scene-fail">
        <b>场景类暂不支持（需要完整引擎）</b>
        <span>这张壁纸是 scene.pkg / scene.json，WebView 里的 WebWallGL 没能装起来。</span>
      </div>
    )
  }
  return <iframe ref={ref} className="backdrop-media backdrop-iframe" src={src} title="Wallpaper Engine 场景" />
}

/**
 * 最底层背景层。没开壁纸时返回 null（连 DOM 都不留），
 * 保证默认观感与未接入前完全一致。
 */
export function Backdrop() {
  const cfg = useBackdrop()
  const { prefs } = usePrefs()
  const url = useBackdropFile()

  // 极简模式：卡片去底色，只留分隔线（prefs.minimalCards，见 lib/prefs + 设置页）
  const minimal = prefs.minimalCards === true
  // 0.5.1：可读性兜底——极简模式正文直接落在纸面/壁纸上，scrim 至少 0.35；
  // 玻璃面至少 0.72，保证次要文字在"最坏的壁纸"上也 ≥4.5:1（实测见 scripts/contrast-check.mjs）。
  const dim = Math.max(cfg.dim, minimal ? 0.35 : 0.25)
  const glass = Math.max(cfg.glass, 0.72)

  // 图片/视频要等本会话真有文件才认为"开启了壁纸"；重开窗口后 kind 还在但文件没了，
  // 这时宁可回到默认外观，也不要留一层黑底把界面压暗。
  const fileServer = useFileServer()
  const steam = cfg.kind === 'steam' ? cfg.steam : null
  const steamAsset = steam ? convertFileSrc(steam.file) : ''
  // 视频/图片走 asset 协议；场景/网页必须等本地文件服务起来（CORS / 相对路径）
  const steamHas =
    !!steam &&
    (steam.type === 'scene'
      ? !!steam.dir && fileServer != null
      : steam.type === 'web'
        ? !!fileUrl(steam.file)
        : !!steamAsset)
  const hasMedia =
    cfg.kind === 'color' ||
    ((cfg.kind === 'image' || cfg.kind === 'video') && !!url) ||
    (cfg.kind === 'steam' && steamHas)
  const on = cfg.kind !== 'none' && hasMedia

  // 字体与壁纸无关：即使没开壁纸也要能切字体（默认 'system' 不写属性 = 原样）
  useEffect(() => {
    applyFont(cfg.font)
    return () => {
      delete document.documentElement.dataset.font
    }
  }, [cfg.font])

  // 极简模式与壁纸无关：没开壁纸时也要生效（卡片去底色 → 文档式长页）
  useEffect(() => {
    const root = document.documentElement
    if (minimal) root.dataset.minimal = 'on'
    else delete root.dataset.minimal
    return () => {
      delete root.dataset.minimal
    }
  }, [minimal])

  useEffect(() => {
    const root = document.documentElement
    if (!on) {
      delete root.dataset.backdrop
      root.style.removeProperty('--bd-blur')
      root.style.removeProperty('--bd-dim')
      root.style.removeProperty('--glass-alpha')
      root.style.removeProperty('--bd-opacity')
      root.style.removeProperty('--bd-liquid')
      return
    }
    root.dataset.backdrop = 'on'
    root.style.setProperty('--bd-blur', `${cfg.blur}px`)
    root.style.setProperty('--bd-dim', String(dim))
    root.style.setProperty('--glass-alpha', String(glass))
    root.style.setProperty('--bd-opacity', String(cfg.opacity / 100))
    root.style.setProperty('--bd-liquid', String(cfg.liquid))
    return () => {
      delete root.dataset.backdrop
      root.style.removeProperty('--bd-blur')
      root.style.removeProperty('--bd-dim')
      root.style.removeProperty('--glass-alpha')
      root.style.removeProperty('--bd-opacity')
      root.style.removeProperty('--bd-liquid')
    }
  }, [on, cfg.blur, dim, glass, cfg.opacity, cfg.liquid])

  if (!on) return null

  return (
    <div
      className="backdrop"
      aria-hidden="true"
      style={cfg.kind === 'color' ? { background: cfg.color } : undefined}
    >
      {cfg.kind === 'video' && url ? (
        <video className="backdrop-media" src={url} muted loop autoPlay playsInline />
      ) : null}
      {cfg.kind === 'image' && url ? <img className="backdrop-media" src={url} alt="" /> : null}
      {cfg.kind === 'steam' && steam ? (
        steam.type === 'video' ? (
          <video className="backdrop-media" src={convertFileSrc(steam.file)} muted loop autoPlay playsInline />
        ) : steam.type === 'image' ? (
          <img className="backdrop-media" src={convertFileSrc(steam.file)} alt="" />
        ) : steam.type === 'web' ? (
          <iframe
            className="backdrop-media backdrop-iframe"
            src={fileUrl(steam.file)}
            title="Wallpaper Engine 网页壁纸"
            sandbox="allow-scripts allow-same-origin allow-pointer-lock"
          />
        ) : steam.type === 'scene' ? (
          <SceneWallpaper pick={steam} />
        ) : null
      ) : null}
      {/* 纯色背景不再压遮罩：用户选的颜色就应该原样显示，暗化只作用于照片/视频 */}
      {cfg.kind !== 'color' ? (
        <>
          {/* 顺序 = 从下往上：壁纸 → 暗化 scrim → 液态玻璃（模糊/饱和/高光） */}
          <div className="backdrop-scrim" />
          <div className="backdrop-liquid" aria-hidden="true" />
          <div className="backdrop-sheen" aria-hidden="true" />
        </>
      ) : null}
    </div>
  )
}
