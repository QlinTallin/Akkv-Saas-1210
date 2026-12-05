import { useEffect, useState } from 'react'

/**
 * Wallpaper Engine 本机库：Rust 扫描结果的类型、Tauri 调用与本地文件 URL 转换。
 *
 * 只有桌面端（Tauri）能扫：浏览器里没有 `window.__TAURI__` 时直接报“不在桌面端”，
 * 设置页会把这句话显示出来，不会假装扫到了 0 个。
 *
 * 本地文件访问走 Tauri asset 协议（src-tauri/tauri.conf.json 的
 * app.security.assetProtocol.enable + Cargo feature `protocol-asset`）：
 * `/D:/SteamLibrary/.../wallpaper.mp4` 这种 `file:///` 会被 WebView 拦，
 * 必须 `convertFileSrc()` 转成 `http://asset.localhost/...`。
 */

export type WallpaperType = 'video' | 'web' | 'scene' | 'image' | 'application'

export interface WallpaperItem {
  title: string
  type: WallpaperType
  /** 壁纸所在目录（绝对路径） */
  dir: string
  /** 主文件绝对路径：video 的视频 / web 的 index.html / scene 的 scene.pkg */
  file: string | null
  /** 预览图绝对路径 */
  preview: string | null
  workshopid: string
  size: number
  source: 'project' | 'workshop'
}

export interface WallpaperScan {
  ok: boolean
  steamFound: boolean
  /** 扫到了 Wallpaper Engine 主程序或创意工坊内容 */
  weFound: boolean
  /** 是否装了 WE 主程序（common/wallpaper_engine）；只有创意工坊内容时为 false */
  mainFound: boolean
  /** 创意工坊订阅条目总数（每个 item id 一个目录，含没有 project.json 的依赖/素材） */
  workshopItems: number
  /** 其中能解析出 project.json 的创意工坊壁纸数 */
  workshopProjects: number
  /** projects/** 下解析出的本地壁纸数 */
  projectItems: number
  steamPath: string | null
  libraries: string[]
  wePaths: string[]
  items: WallpaperItem[]
}

/** 选中并写进 prefs 的壁纸（路径可跨会话，和 object URL 不同） */
export interface WallpaperPick {
  dir: string
  title: string
  type: WallpaperType
  file: string
  preview: string
  workshopid: string
  size: number
}

/** WE 默认安装位置（空状态里给用户看） */
export const WE_DEFAULT_PATH = 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\wallpaper_engine'

interface TauriCore {
  invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>
  convertFileSrc?: (path: string) => string
}

function core(): TauriCore | null {
  const w = window as unknown as { __TAURI__?: { core?: TauriCore } }
  return w.__TAURI__?.core ?? null
}

/** 当前是不是跑在 Tauri 壳里（浏览器调试时没有本地文件访问） */
export function isDesktop(): boolean {
  return typeof core()?.invoke === 'function'
}

/** 本地绝对路径 → WebView 可访问的 asset URL；不在桌面端返回空串 */
export function convertFileSrc(path: string | null | undefined): string {
  if (!path) return ''
  const fn = core()?.convertFileSrc
  if (typeof fn !== 'function') return ''
  try {
    return fn(path)
  } catch {
    return ''
  }
}

// ------------------------------------------------------------ 本地文件服务
//
// 场景/网页壁纸不能直接吃 asset:// URL：
//   · 渲染器用 fetch + Range 读 scene.pkg，asset 协议不做 CORS 预检；
//   · 网页壁纸的 index.html 要相对加载同目录的 css/js/图片，asset URL 拼相对路径会坏。
// 所以 Rust 侧起了一个只监听 127.0.0.1 的只读文件服务（见 src-tauri/src/we_fileserve.rs），
// 这里负责拿端口并把绝对路径转成它的 URL。

let fileServerPort: number | null = null
let fileServerPending = false

/** 等一次 scene_server_port；返回端口（未就绪返回 null，组件会在就绪后重渲染） */
export function useFileServer(): number | null {
  const [, bump] = useState(0)
  useEffect(() => {
    if (fileServerPort != null) return
    if (fileServerPending) {
      const t = window.setInterval(() => {
        if (fileServerPort != null) {
          window.clearInterval(t)
          bump((x) => x + 1)
        }
      }, 120)
      return () => window.clearInterval(t)
    }
    const invoke = core()?.invoke
    if (typeof invoke !== 'function') return
    fileServerPending = true
    invoke<number>('scene_server_port')
      .then((port) => {
        if (typeof port === 'number' && port > 0) {
          fileServerPort = port
          bump((x) => x + 1)
        }
      })
      .catch(() => {
        /* 端口没起来：场景/网页壁纸会显示不支持 */
      })
      .finally(() => {
        fileServerPending = false
      })
  }, [])
  return fileServerPort
}

/** 本地文件服务的根 URL（未就绪返回空串） */
export function fileServerBase(): string {
  return fileServerPort == null ? '' : `http://127.0.0.1:${fileServerPort}/f`
}

/** 绝对路径 → 本地文件服务 URL（未就绪/非桌面端返回空串）
 *
 *  按目录层级编码：`D:\a\b\index.html` → `/f/D%3A/a/b/index.html`，
 *  这样网页壁纸里 `<base href=".">` 和 `styles.css` 这类相对资源才能解析到
 *  同一目录（整条路径塞成一个 segment 会让相对地址落到 `/f/` 根上）。
 */
export function fileUrl(path: string | null | undefined): string {
  const base = fileServerBase()
  if (!base || !path) return ''
  const enc = path
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
    .map((seg) => (seg.includes(':') ? seg.replace(':', '%3A') : encodeURIComponent(seg)))
    .join('/')
  return `${base}/${enc}`
}

/** 扫描本机 WE 库；非桌面端抛错，让界面显示“只在桌面端可用” */
export async function scanWallpapers(): Promise<WallpaperScan> {
  const invoke = core()?.invoke
  if (typeof invoke !== 'function') {
    throw new Error('只在桌面端可用：浏览器里没有权限读本机 Steam 库')
  }
  const raw = await invoke<string>('scan_wallpapers')
  const data = JSON.parse(raw) as WallpaperScan
  return {
    ok: data.ok !== false,
    steamFound: !!data.steamFound,
    weFound: !!data.weFound,
    mainFound: !!data.mainFound,
    workshopItems: Number(data.workshopItems) || 0,
    workshopProjects: Number(data.workshopProjects) || 0,
    projectItems: Number(data.projectItems) || 0,
    steamPath: data.steamPath ?? null,
    libraries: Array.isArray(data.libraries) ? data.libraries : [],
    wePaths: Array.isArray(data.wePaths) ? data.wePaths : [],
    items: Array.isArray(data.items) ? data.items : [],
  }
}

/**
 * 只有创意工坊内容、没装 WE 主程序时的提示。
 * 文案是需求里点名要原样出现的那句：创意工坊内容可以只下内容不装主程序，
 * 这时 video/web 靠自己就能放，scene 需要 WE 的引擎文件（我们 vendored 的
 * WebWallGL 是另一个 Web 实现，不等于主程序的引擎）。
 */
export function workshopOnlyWarning(scan: WallpaperScan): string {
  if (scan.mainFound || scan.workshopItems <= 0) return ''
  return `检测到 ${scan.workshopItems} 个创意工坊壁纸，但没找到 Wallpaper Engine 主程序，video/web 类型仍可播放，scene 类型需要主程序的引擎文件`
}

export function fmtSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB']
  let v = bytes
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i += 1
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(v >= 10 ? 0 : 1)} ${units[i]}`
}

export const TYPE_LABEL: Record<WallpaperType, string> = {
  video: '视频',
  web: '网页',
  scene: '场景',
  image: '图片',
  application: '程序',
}

/** 这种壁纸能不能真的放（application 是 .exe，不能当背景；scene 还要看场景支持状态） */
export function isPlayable(item: WallpaperItem): boolean {
  if (item.type === 'application') return false
  if (item.type === 'scene') return !!item.file && item.file.toLowerCase().endsWith('.pkg')
  if (item.type === 'web') return !!item.file
  return !!item.file
}

/** 场景类只支持 scene.pkg（scene.json 需要完整引擎） */
export function sceneReason(item: WallpaperItem): string {
  if (item.type !== 'scene') return ''
  if (!item.file) return '缺少场景主文件'
  if (!item.file.toLowerCase().endsWith('.pkg')) return '场景类暂不支持（需要完整引擎）'
  return ''
}
