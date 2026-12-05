import { useCallback, useEffect, useState } from 'react'

export type Theme = 'light' | 'dark'

const KEY = 'fastapp.console.theme'

function systemPrefers(): Theme {
  if (typeof window === 'undefined') return 'light'
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function readStored(): Theme | null {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'dark' || v === 'light' ? v : null
  } catch {
    return null
  }
}

function apply(theme: Theme) {
  if (typeof document === 'undefined') return
  if (theme === 'dark') document.documentElement.dataset.theme = 'dark'
  else delete document.documentElement.dataset.theme
}

/** 原生标题栏跟随应用主题（Windows 标题栏在暗色下不再是白色）。 */
function applyNative(theme: Theme) {
  void import('./lib/desktop')
    .then((m) => m.setNativeWindowTheme(theme))
    .catch(() => undefined)
}

/**
 * 暗色模式。
 *
 * 三件事决定了它的写法：
 * 1. 第一次进来跟随系统偏好，之后记住手动选择（不然每次刷新都跳回亮色）。
 * 2. 主题挂在 <html data-theme> 上，而不是 React state 往下传样式——否则每个组件都要接一个 prop。
 * 3. 首屏渲染前就把属性写上去（index.html 里那段内联脚本），否则会先闪一帧白。
 */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(() => readStored() ?? systemPrefers())
  /** 用户是否手动选过主题：没选过时继续跟随系统变更。 */
  const [explicit, setExplicit] = useState<boolean>(() => readStored() !== null)

  useEffect(() => {
    apply(theme)
    applyNative(theme)
    try {
      if (explicit) localStorage.setItem(KEY, theme)
    } catch {
      /* 隐私模式下写不了 localStorage，不影响使用 */
    }
  }, [theme, explicit])

  // 没手动选过时跟随系统深浅（用户选过就尊重用户）。
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!mq) return
    const onChange = () => {
      if (!explicit) setThemeState(mq.matches ? 'dark' : 'light')
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [explicit])

  const setTheme = useCallback((next: Theme) => {
    setExplicit(true)
    setThemeState(next)
  }, [])

  const toggle = useCallback(() => {
    setExplicit(true)
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'))
  }, [])

  return { theme, setTheme, toggle }
}
