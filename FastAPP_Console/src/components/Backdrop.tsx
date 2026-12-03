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
 * 没做的：Scene/Web 实时渲染（依赖 WebWallGL 原生引擎）、WE 库扫描、视频转码、
 * 暂停策略 —— 见 `文档/壁纸插件拆解.md`。
 *
 * 文件选择只活在**当前会话**：`URL.createObjectURL` 出来的地址关掉窗口就没了，
 * 所以设置里只存文件名用于提示，不假装持久化。
 */
import { useEffect, useSyncExternalStore } from 'react'
import { getPref, setPref, usePrefs } from '../lib/prefs'

export type BackdropKind = 'none' | 'image' | 'video' | 'color'

export interface BackdropConfig {
  kind: BackdropKind
  /** 纯色背景（kind = 'color' 时用） */
  color: string
  /** 玻璃 backdrop-filter 的模糊半径（px） */
  blur: number
  /** 黑色遮罩不透明度（0–1） */
  dim: number
  /** 玻璃面不透明度（0–1，越大越实） */
  glass: number
  /** 选中的文件名，仅用于在设置里显示"上次选的是哪个文件" */
  name: string
}

export const BACKDROP_DEFAULT: BackdropConfig = {
  kind: 'none',
  color: '#4f628f',
  blur: 16,
  dim: 0.25,
  glass: 0.62,
  name: '',
}

const KEY = 'backdrop'

function num(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/**
 * 把 prefs 里那个自由 JSON 读成配置。
 * 手改过 / 老版本写坏的字段一律回默认值，不让一个坏字段把整页背景搞崩。
 */
export function readBackdrop(raw: unknown): BackdropConfig {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const kind = o.kind === 'image' || o.kind === 'video' || o.kind === 'color' ? o.kind : 'none'
  return {
    kind,
    color: typeof o.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(o.color) ? o.color : BACKDROP_DEFAULT.color,
    blur: Math.round(num(o.blur, 0, 40, BACKDROP_DEFAULT.blur)),
    dim: num(o.dim, 0, 0.8, BACKDROP_DEFAULT.dim),
    glass: num(o.glass, 0.4, 1, BACKDROP_DEFAULT.glass),
    name: typeof o.name === 'string' ? o.name.slice(0, 120) : '',
  }
}

/** 写回 `user_prefs.backdrop`（走 lib/prefs 的防抖 + 本地缓存 + 服务端同步） */
export function saveBackdrop(patch: Partial<BackdropConfig>): void {
  const next = { ...readBackdrop(getPref(KEY, {})), ...patch }
  setPref(KEY, next)
}

/** 当前配置（订阅 lib/prefs 的模块级缓存） */
export function useBackdrop(): BackdropConfig {
  const { prefs } = usePrefs()
  return readBackdrop(prefs[KEY])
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

/**
 * 最底层背景层。没开壁纸时返回 null（连 DOM 都不留），
 * 保证默认观感与未接入前完全一致。
 */
export function Backdrop() {
  const cfg = useBackdrop()
  const url = useBackdropFile()

  // 图片/视频要等本会话真有文件才认为"开启了壁纸"；重开窗口后 kind 还在但文件没了，
  // 这时宁可回到默认外观，也不要留一层黑底把界面压暗。
  const hasMedia = cfg.kind === 'color' || ((cfg.kind === 'image' || cfg.kind === 'video') && !!url)
  const on = cfg.kind !== 'none' && hasMedia

  useEffect(() => {
    const root = document.documentElement
    if (!on) {
      delete root.dataset.backdrop
      root.style.removeProperty('--bd-blur')
      root.style.removeProperty('--bd-dim')
      root.style.removeProperty('--glass-alpha')
      return
    }
    root.dataset.backdrop = 'on'
    root.style.setProperty('--bd-blur', `${cfg.blur}px`)
    root.style.setProperty('--bd-dim', String(cfg.dim))
    root.style.setProperty('--glass-alpha', String(cfg.glass))
    return () => {
      delete root.dataset.backdrop
      root.style.removeProperty('--bd-blur')
      root.style.removeProperty('--bd-dim')
      root.style.removeProperty('--glass-alpha')
    }
  }, [on, cfg.blur, cfg.dim, cfg.glass])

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
      {/* 纯色背景不再压遮罩：用户选的颜色就应该原样显示，暗化只作用于照片/视频 */}
      {cfg.kind !== 'color' ? <div className="backdrop-scrim" /> : null}
    </div>
  )
}
