/**
 * 个人偏好：视图模式、核算口径、布局。
 *
 * 为什么放模块级缓存而不是 Context：
 *   偏好是"读多写少"的全局配置，页面切换时不该重新请求；
 *   用订阅 + localStorage 兜底，断网时也能保持上次的选择。
 *
 * 为什么写回服务端：换电脑还要是同一套视图，否则"自定义"只在当前浏览器成立。
 */
import { useEffect, useState } from 'react'
import { api, type UserPrefs } from '../api'

const KEY = 'fastapp.console.prefs'
let cache: UserPrefs = {}
try {
  cache = JSON.parse(localStorage.getItem(KEY) ?? '{}') as UserPrefs
} catch {
  cache = {}
}
const subs = new Set<() => void>()
let loaded = false
let timer: number | undefined

function notify(): void {
  for (const fn of subs) fn()
}

function persistLocal(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(cache))
  } catch {
    /* 隐私模式下 localStorage 可能不可写，忽略 */
  }
}

/** 登录后调一次：把服务端偏好合并进来（服务端为准，本地作兜底） */
export async function loadPrefs(): Promise<void> {
  if (loaded) return
  loaded = true
  try {
    const r = await api.prefs()
    cache = { ...cache, ...r.payload }
    persistLocal()
    notify()
  } catch {
    /* 没登录 / 老后端没有这个接口：用本地的就行 */
  }
}

export function getPref<T>(key: string, fallback: T): T {
  const v = cache[key]
  return (v as T) ?? fallback
}

/** 当前整份偏好快照（只读用）。设置页保存局部补丁时用它合并，避免覆盖 setPref 刚写进去的键。 */
export function allPrefs(): UserPrefs {
  return { ...cache }
}

export function setPref(key: string, value: unknown): void {
  cache = { ...cache, [key]: value }
  persistLocal()
  notify()
  window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    void api.savePrefs(cache).catch(() => undefined)
  }, 400)
}

export function usePrefs(): { prefs: UserPrefs; set: typeof setPref } {
  const [, force] = useState(0)
  useEffect(() => {
    const fn = () => force((n) => n + 1)
    subs.add(fn)
    return () => {
      subs.delete(fn)
    }
  }, [])
  return { prefs: cache, set: setPref }
}

/** 某个页面当前的视图模式 */
export function useViewMode(page: string, fallback: string): [string, (v: string) => void] {
  const { prefs, set } = usePrefs()
  const current = prefs.viewMode?.[page] ?? fallback
  return [
    current,
    (v: string) => set('viewMode', { ...(prefs.viewMode ?? {}), [page]: v }),
  ]
}

/** 导出设置：下载一个 json，换电脑或重装时导回来。 */
export function exportPrefs() {
  const blob = new Blob([JSON.stringify(cache, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `fastapp-prefs-${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  URL.revokeObjectURL(url)
}

/** 导入设置：选文件后合并写入并同步到服务端。 */
export function importPrefs() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'application/json'
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file) return
    try {
      const text = await file.text()
      const data = JSON.parse(text) as Record<string, unknown>
      cache = { ...cache, ...(data as UserPrefs) }
      persistLocal()
      notify()
      void api.savePrefs(cache).catch(() => undefined)
    } catch {
      window.alert('这个文件不是有效的设置文件')
    }
  }
  input.click()
}

/** 清除本机缓存：只清浏览器侧（token 与设置），不动服务端数据。 */
export function clearLocalCache() {
  if (!window.confirm('清除本机缓存？会退出登录，但服务器上的订单和数据都不动。')) return
  const keys = [
    'fastapp.console.token',
    'fastapp.console.prefs',
    'fastapp.console.theme',
    'fastapp.console.free.orders',
    'fastapp.console.free.schedule',
  ]
  for (const k of keys) window.localStorage.removeItem(k)
  window.location.reload()
}
