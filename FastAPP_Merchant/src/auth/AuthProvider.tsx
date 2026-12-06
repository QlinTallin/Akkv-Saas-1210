import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { api } from '@/api'
import { setUnauthorizedHandler } from '@/api/http'
import type { Me } from '@/api/types'
import { clearSession, getToken, loadApiBase, migrateLegacyToken, setSession } from '@/lib/storage'

interface AuthValue {
  user: Me | null
  ready: boolean
  isStaff: boolean
  login: (phone: string, code: string) => Promise<Me>
  loginWithPassword: (phone: string, password: string) => Promise<Me>
  logout: () => Promise<void>
  refresh: () => Promise<void>
}

const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<Me | null>(null)
  const [ready, setReady] = useState(false)

  const logout = useCallback(async () => {
    await clearSession()
    setUser(null)
  }, [])

  const refresh = useCallback(async () => {
    let token: string | null = null
    try {
      token = await getToken()
    } catch (error) {
      // 安全存储异常时按登出处理，不能把用户卡在启动页
      console.warn('[auth] 读取登录态失败，已登出', error)
      await clearSession().catch(() => {})
      setUser(null)
      return
    }
    if (!token) {
      setUser(null)
      return
    }
    try {
      setUser(await api.me())
    } catch {
      await clearSession()
      setUser(null)
    }
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        await loadApiBase()
        // 旧版本把 token 明文存在 AsyncStorage，升级后迁移进 SecureStore
        await migrateLegacyToken()
        await refresh()
      } catch (error) {
        console.warn('[auth] 初始化登录态失败，已登出', error)
        await clearSession().catch(() => {})
        setUser(null)
      } finally {
        setReady(true)
      }
    })()
    setUnauthorizedHandler(() => {
      void logout()
    })
    return () => setUnauthorizedHandler(null)
  }, [refresh, logout])

  const login = useCallback(async (phone: string, code: string) => {
    const res = await api.phoneLogin(phone, code)
    if (res.user.role === 'customer') {
      throw new Error('这是客户账号，请用工作室的管理员或摄影师手机号登录')
    }
    await setSession(res.token, res.user)
    setUser(res.user)
    return res.user
  }, [])

  const loginWithPassword = useCallback(async (phone: string, password: string) => {
    const res = await api.loginWithPassword(phone, password)
    if (res.user.role === 'customer') {
      throw new Error('这是客户账号，请用工作室的管理员或摄影师手机号登录')
    }
    await setSession(res.token, res.user)
    setUser(res.user)
    return res.user
  }, [])

  const value = useMemo<AuthValue>(
    () => ({
      user,
      ready,
      isStaff: !!user && user.role !== 'customer',
      login,
      loginWithPassword,
      logout,
      refresh,
    }),
    [user, ready, login, loginWithPassword, logout, refresh],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth 必须在 AuthProvider 内使用')
  return ctx
}
