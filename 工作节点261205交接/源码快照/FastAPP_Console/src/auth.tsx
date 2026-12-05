import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { api, getToken, setToken, type User } from './api'
import { syncBridgeSession } from './lib/bridge'

interface AuthState {
  user: User | null
  ready: boolean
  login: (phone: string, code: string) => Promise<void>
  logout: () => void
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let alive = true
    const boot = async () => {
      if (!getToken()) {
        setReady(true)
        void syncBridgeSession()
        return
      }
      try {
        const me = await api.me()
        if (alive) setUser(me)
        void syncBridgeSession()
      } catch {
        setToken(null)
        void syncBridgeSession()
      } finally {
        if (alive) setReady(true)
      }
    }
    void boot()
    const onExpired = () => {
      setUser(null)
      void syncBridgeSession()
    }
    window.addEventListener('fastapp:expired', onExpired)
    return () => {
      alive = false
      window.removeEventListener('fastapp:expired', onExpired)
    }
  }, [])

  const login = useCallback(async (phone: string, code: string) => {
    const result = await api.login(phone, code)
    setToken(result.token)
    setUser(result.user)
    void syncBridgeSession()
  }, [])

  const logout = useCallback(() => {
    setToken(null)
    setUser(null)
    void syncBridgeSession()
  }, [])

  const value = useMemo(() => ({ user, ready, login, logout }), [user, ready, login, logout])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth 必须在 AuthProvider 内使用')
  return ctx
}

/** 后台只允许店长/摄影师进来；客户账号登录后提示去小程序 */
export function isStaff(user: User | null): boolean {
  return user?.role === 'admin' || user?.role === 'photographer'
}
