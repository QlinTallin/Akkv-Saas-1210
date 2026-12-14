import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { PropsWithChildren } from 'react'
import Taro from '@tarojs/taro'
import { api } from '@/api'
import { clearToken, getToken, setToken } from '@/api/http'
import { invalidate } from '@/hooks/useQuery'
import { STORAGE_KEYS } from '@/shared/constants'
import type { AuthResult, User } from '@/shared/types'

/**
 * 登录状态 —— 5 条并存路径收敛成 3 条：
 *   1) 微信 jscode2session（主路径，静默登录）
 *   2) 手机号 + 验证码（老用户换设备找回）
 *   3) 游客（不登录也能看内容，下单时再引导）
 * 老的"用户名拼假邮箱 @miaoda.com"路径已彻底删除。
 */

interface AuthValue {
  user?: User
  token: string
  ready: boolean
  isMerchant: boolean
  loginWithWechat: () => Promise<User>
  loginAsGuest: () => Promise<User>
  loginWithPhone: (phone: string, code: string) => Promise<User>
  /** 已登录账号（游客/微信）补绑手机号：保留原账号与订单归属，只更新 user；需短信验证码 */
  bindPhone: (phone: string, code: string) => Promise<User>
  logout: () => void
  refresh: () => Promise<void>
}

const AuthContext = createContext<AuthValue | null>(null)

function readCachedUser(): User | undefined {
  const cached = Taro.getStorageSync(STORAGE_KEYS.user) as User | '' | undefined
  return cached && typeof cached === 'object' ? cached : undefined
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [token, setTokenState] = useState<string>(() => getToken())
  const [user, setUser] = useState<User | undefined>(readCachedUser)
  const [ready, setReady] = useState(false)

  const apply = useCallback((result: AuthResult): User => {
    // 换账号（游客→微信、账号 A→B）时上一账号的订单缓存必须作废，否则会短暂显示别人的订单
    invalidate()
    setToken(result.token)
    setTokenState(result.token)
    Taro.setStorageSync(STORAGE_KEYS.user, result.user)
    setUser(result.user)
    return result.user
  }, [])

  /** 清 token + 用户 + 所有查询缓存：退出登录 / 登录过期都走这里 */
  const resetClientState = useCallback(() => {
    invalidate()
    setTokenState('')
    setUser(undefined)
  }, [])

  const refresh = useCallback(async () => {
    if (!getToken()) return
    try {
      const me = await api.me()
      Taro.setStorageSync(STORAGE_KEYS.user, me)
      setUser(me)
    } catch {
      clearToken()
      resetClientState()
    }
  }, [resetClientState])

  useEffect(() => {
    let alive = true
    void (async () => {
      if (getToken()) await refresh()
      if (alive) setReady(true)
    })()
    return () => {
      alive = false
    }
  }, [refresh])

  useEffect(() => {
    const onExpired = () => {
      // 401 之后缓存里的订单/详情也属于失效会话，一并清掉
      clearToken()
      resetClientState()
    }
    Taro.eventCenter.on('auth:expired', onExpired)
    return () => {
      Taro.eventCenter.off('auth:expired', onExpired)
    }
  }, [resetClientState])

  const loginWithWechat = useCallback(async () => {
    const { code } = await Taro.login()
    return apply(await api.wechatLogin(code))
  }, [apply])

  const loginAsGuest = useCallback(async () => apply(await api.guestLogin()), [apply])

  const loginWithPhone = useCallback(
    async (phone: string, code: string) => apply(await api.phoneLogin(phone, code)),
    [apply],
  )

  const bindPhone = useCallback(async (phone: string, code: string) => {
    const next = await api.bindPhone(phone, code)
    Taro.setStorageSync(STORAGE_KEYS.user, next)
    setUser(next)
    return next
  }, [])

  const logout = useCallback(() => {
    clearToken()
    resetClientState()
  }, [resetClientState])

  const value = useMemo<AuthValue>(
    () => ({
      user,
      token,
      ready,
      isMerchant: user?.role === 'admin' || user?.role === 'photographer',
      loginWithWechat,
      loginAsGuest,
      loginWithPhone,
      bindPhone,
      logout,
      refresh,
    }),
    [user, token, ready, loginWithWechat, loginAsGuest, loginWithPhone, bindPhone, logout, refresh],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth 必须在 AuthProvider 内使用')
  return ctx
}
