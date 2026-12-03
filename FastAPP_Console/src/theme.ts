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

/**
 * 暗色模式。
 *
 * 三件事决定了它的写法：
 * 1. 第一次进来跟随系统偏好，之后记住手动选择（不然每次刷新都跳回亮色）。
 * 2. 主题挂在 <html data-theme> 上，而不是 React state 往下传样式——否则每个组件都要接一个 prop。
 * 3. 首屏渲染前就把属性写上去（index.html 里那段内联脚本），否则会先闪一帧白。
 */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => readStored() ?? systemPrefers())

  useEffect(() => {
    apply(theme)
    try {
      localStorage.setItem(KEY, theme)
    } catch {
      /* 隐私模式下写不了 localStorage，不影响使用 */
    }
  }, [theme])

  const toggle = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
  }, [])

  return { theme, setTheme, toggle }
}
