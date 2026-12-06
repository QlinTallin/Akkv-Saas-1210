import AsyncStorage from '@react-native-async-storage/async-storage'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import { accentOf, DEFAULT_ACCENT_KEY, isAccentKey, type Accent, type AccentKey } from './accent'
import { c } from './tokens'

const KEY_ACCENT = 'fastapp.accent'

interface ThemeValue {
  accent: Accent
  accentKey: AccentKey
  /** 启动时是否已经从本地读完（读完再渲染，避免先闪一下默认色） */
  ready: boolean
  setAccent: (key: AccentKey) => void
}

const ThemeContext = createContext<ThemeValue | null>(null)

/**
 * 主题 Provider：本地读 accent、切换时写回并立刻重渲染。
 *
 * 用 AsyncStorage 而不是 SecureStore：这是"外观偏好"，不是密钥，
 * 放 SecureStore 反而受 2KB 限制、在没有安全硬件的设备上还会抛错。
 * 读失败/值非法一律回退默认色，绝不让启动卡住。
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [accentKey, setAccentKey] = useState<AccentKey>(DEFAULT_ACCENT_KEY)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const saved = await AsyncStorage.getItem(KEY_ACCENT)
        if (alive && isAccentKey(saved)) setAccentKey(saved)
      } catch (error) {
        console.warn('[theme] 读取强调色失败，使用默认色', error)
      } finally {
        if (alive) setReady(true)
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  const setAccent = useCallback((key: AccentKey) => {
    // 先改内存里的状态（立刻重渲染），再异步落盘；写失败不回滚，下次启动退回旧值而已
    setAccentKey(key)
    void AsyncStorage.setItem(KEY_ACCENT, key).catch((error) => {
      console.warn('[theme] 保存强调色失败', error)
    })
  }, [])

  const accent = useMemo(() => accentOf(accentKey), [accentKey])
  const value = useMemo<ThemeValue>(
    () => ({ accent, accentKey, ready, setAccent }),
    [accent, accentKey, ready, setAccent],
  )

  return (
    <ThemeContext.Provider value={value}>
      {ready ? children : <View style={{ flex: 1, backgroundColor: c.bg }} />}
    </ThemeContext.Provider>
  )
}

/** 组件里取当前强调色。样式要跟着主题变时用它。 */
export function useAccent(): Accent {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useAccent 必须在 ThemeProvider 内使用')
  return ctx.accent
}

/** 设置页要读 key / 改 key 时用它。 */
export function useTheme(): ThemeValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme 必须在 ThemeProvider 内使用')
  return ctx
}
