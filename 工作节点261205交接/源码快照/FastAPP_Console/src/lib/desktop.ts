/**
 * 桌面壳（Tauri）能力：开机自启、关闭主窗口行为。
 *
 * 为什么单独一个模块：
 *   设置页和启动入口都要用；而且 @tauri-apps/plugin-autostart 只在桌面端有意义，
 *   浏览器预览（vite dev / Web 版）里没有 Rust 进程，统一在这里判断并给出可读错误。
 */
import { invoke } from '@tauri-apps/api/core'
import {
  disable as autostartDisable,
  enable as autostartEnable,
  isEnabled as autostartIsEnabled,
} from '@tauri-apps/plugin-autostart'
import { getPref } from './prefs'

/** 本机桥/插件的最近调用状态（Rust plugin_bridge::plugin_status 的返回）。 */
export interface PluginStatus {
  ok: boolean
  port: number | null
  lastSeenAgoSec: number | null
  plugin: 'lr' | 'ps' | null
  staleSec: number
  fresh: boolean
}

/** 是否跑在 Tauri 桌面壳里（浏览器预览里没有 __TAURI_INTERNALS__）。 */
export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

/** 读开机自启状态；非桌面环境 / 命令不可用时返回 null（界面按“不可用”显示）。 */
export async function getAutostartEnabled(): Promise<boolean | null> {
  if (!isDesktopApp()) return null
  try {
    return await autostartIsEnabled()
  } catch {
    return null
  }
}

/** 开/关开机自启；失败直接抛出，让设置页显示红字而不是静默失败。 */
export async function setAutostartEnabled(enabled: boolean): Promise<void> {
  if (!isDesktopApp()) throw new Error('当前是浏览器预览，开机自启只能在桌面端设置')
  if (enabled) await autostartEnable()
  else await autostartDisable()
}

/** 把「关闭主窗口时」的选择同步给 Rust（true = 最小化到托盘，false = 直接退出）。 */
export async function syncCloseToTray(closeToTray: boolean): Promise<void> {
  if (!isDesktopApp()) return
  await invoke('set_close_to_tray', { enabled: closeToTray })
}

/**
 * 启动/登录后用本机偏好同步一次关闭行为。
 * Rust 侧默认 true，这里补上服务端偏好（例如用户上次选了“直接退出”）。
 */
export function syncCloseToTrayFromPrefs(): void {
  void syncCloseToTray(getPref('closeToTray', true)).catch(() => undefined)
}

/** 工作台徽标轮询：插件最近一次调用时间。非桌面端 / 命令缺失时返回 null。 */
export async function getPluginStatus(): Promise<PluginStatus | null> {
  if (!isDesktopApp()) return null
  try {
    const raw = await invoke<string>('plugin_status')
    return JSON.parse(raw) as PluginStatus
  } catch {
    return null
  }
}

/**
 * 把应用主题同步给 Windows 原生标题栏（Tauri 2 window.setTheme）。
 *
 * Windows 10 1809+ / 11 的标题栏跟着它变深浅；老系统上可能静默不生效，
 * 此时退化为 tauri.conf.json 的静态 theme 配置，不该让切主题报错。
 * 需要 capabilities 里的 core:window:allow-set-theme 权限。
 */
export async function setNativeWindowTheme(theme: 'light' | 'dark' | null): Promise<void> {
  if (!isDesktopApp()) return
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    await getCurrentWindow().setTheme(theme)
  } catch {
    /* 老系统/无权限时忽略：界面主题已经切了，标题栏跟随是增强项 */
  }
}
