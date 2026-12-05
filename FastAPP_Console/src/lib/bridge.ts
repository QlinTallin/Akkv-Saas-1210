/**
 * LrC 插件本地桥的前端对接（只在 Tauri 桌面壳里生效）。
 *
 * 插件 → 127.0.0.1:17321~17329 的桥；桥替插件去调后端（鉴权、重试、错误提示全在桌面端）。
 * admin token 存在 localStorage 里、Rust 读不到，所以这里在启动/登录/退出后把它写进
 * Rust 的内存全局（set_bridge_session）；后端源站也一起给，桥才知道往哪转发。
 *
 * 浏览器预览（vite dev / Web 版）里没有 Rust 进程：所有函数都会安全地返回 null 或抛中文错误。
 */
import { invoke } from '@tauri-apps/api/core'
import { getToken, PREVIEW_BASE } from '../api'
import { isDesktopApp } from './desktop'

export interface BridgeStatus {
  running: boolean
  port: number | null
  hasToken: boolean
  apiBase: string
  pluginDir: string
  version: string
}

/**
 * 后端源站（桥从 Rust 直连后端，必须绝对地址）。
 * 生产包里 VITE_API_BASE = http://192.168.100.249:3000；dev 下为空 → 交给 Rust 用默认值。
 */
function backendBase(): string {
  const raw = (PREVIEW_BASE || '').trim()
  if (!raw) return ''
  try {
    return new URL(raw).origin
  } catch {
    return raw.replace(/\/+$/, '')
  }
}

let lastSynced = ''

/** 把当前登录态同步给 Rust 桥；同 token + 同后端地址只发一次（force 用于设置页手动重试）。 */
export async function syncBridgeSession(force = false): Promise<void> {
  if (!isDesktopApp()) return
  const token = getToken()
  const base = backendBase()
  const key = `${token}|${base}`
  if (!force && key === lastSynced) return
  try {
    await invoke('set_bridge_session', { token, apiBase: base || null })
    lastSynced = key
  } catch {
    // 老版本桌面端可能没有这个命令；静默失败，不影响正常开单。
    lastSynced = ''
  }
}

/** 读桥的运行状态；浏览器预览返回 null。 */
export async function getBridgeStatus(): Promise<BridgeStatus | null> {
  if (!isDesktopApp()) return null
  const raw = await invoke<string>('bridge_status')
  return JSON.parse(raw) as BridgeStatus
}

/** 弹系统文件夹选择框；取消返回 null。 */
export async function pickPluginInstallDir(): Promise<string | null> {
  if (!isDesktopApp()) throw new Error('当前是浏览器预览，安装插件只能在桌面端操作')
  const picked = await invoke<string | null>('pick_plugin_install_dir')
  return picked ?? null
}

/** 把随包的 .lrplugin 复制到指定目录，返回最终插件包绝对路径。 */
export async function installLrPlugin(targetDir: string): Promise<string> {
  return invoke<string>('install_lr_plugin', { targetDir })
}

/** 兜底：复制到「文档」并返回路径（用户没选目录时用）。 */
export async function installLrPluginToDocuments(): Promise<string> {
  return invoke<string>('install_lr_plugin_to_documents')
}

/** 打开插件所在文件夹（会先确保「文档」下有一份，返回插件包路径）。 */
export async function openPluginDir(): Promise<string> {
  return invoke<string>('open_plugin_dir')
}
