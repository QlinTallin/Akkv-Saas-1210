import { useCallback, useEffect, useRef, useState } from 'react'
import { toApiError, type ApiError } from '@/api/errors'

/**
 * 取数 hook —— 替代"每个页面自己写 useEffect + useState + 三个 loading 变量"。
 *
 * 设计取舍：
 * - 带一个 30 秒的内存缓存，页面来回切换不重复请求（小程序 tabBar 切页很频繁）。
 * - 不做全局状态管理（zustand/redux）：服务端数据用这个，表单用 useForm，
 *   弹层用 useSheet —— 三者覆盖了这个应用 95% 的状态。
 */

interface CacheEntry {
  at: number
  data: unknown
}

const cache = new Map<string, CacheEntry>()
const DEFAULT_TTL = 30_000

/** 写操作后让相关列表失效，例如下单成功后 invalidate('orders') */
export function invalidate(prefix?: string): void {
  if (!prefix) {
    cache.clear()
    return
  }
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key)
  }
}

export interface QueryResult<T> {
  data?: T
  loading: boolean
  error?: string
  /** 后端的业务错误码（如 LOGIN_REQUIRED / NOT_ORDER_OWNER），页面按场景给不同引导 */
  errorCode?: string
  reload: () => Promise<void>
}

interface QueryState<T> {
  data?: T
  loading: boolean
  error?: string
  errorCode?: string
}

export function useQuery<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: { enabled?: boolean; ttl?: number } = {},
): QueryResult<T> {
  const { enabled = true, ttl = DEFAULT_TTL } = options
  const [state, setState] = useState<QueryState<T>>(() => {
    // 未启用（例如未登录）时不要从缓存里"借"一份数据：那可能是上一个账号的订单
    if (!enabled) return { loading: false }
    const hit = cache.get(key)
    return hit ? { data: hit.data as T, loading: false } : { loading: true }
  })

  const mounted = useRef(true)
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher

  const load = useCallback(
    async (force: boolean) => {
      if (!enabled) return
      const hit = cache.get(key)
      if (!force && hit && Date.now() - hit.at < ttl) {
        setState({ data: hit.data as T, loading: false })
        return
      }
      setState(prev => ({ ...prev, loading: true, error: undefined, errorCode: undefined }))
      try {
        const data = await fetcherRef.current()
        cache.set(key, { at: Date.now(), data })
        if (mounted.current) setState({ data, loading: false })
      } catch (e) {
        const err = toApiError(e)
        if (mounted.current) setState(prev => ({ ...prev, loading: false, error: err.message, errorCode: err.code }))
      }
    },
    [key, enabled, ttl],
  )

  useEffect(() => {
    mounted.current = true
    // 退出登录 / 换账号后 enabled 变 false：立刻扔掉上一份数据，别让旧订单继续显示
    if (!enabled) {
      setState({ loading: false })
      return () => {
        mounted.current = false
      }
    }
    void load(false)
    return () => {
      mounted.current = false
    }
  }, [load, enabled])

  const reload = useCallback(() => load(true), [load])

  return { ...state, reload }
}

/** 写操作 hook：统一 submitting / error，避免每个页面重复写 try-catch */
export function useMutation<TArgs extends unknown[], TResult>(
  fn: (...args: TArgs) => Promise<TResult>,
  options: {
    onSuccess?: (result: TResult) => void
    /** 第二个参数带原始错误码：页面可以据此区分 403 LOGIN_REQUIRED 之类的业务分支 */
    onError?: (message: string, error: ApiError) => void
  } = {},
) {
  const [submitting, setSubmitting] = useState(false)
  const fnRef = useRef(fn)
  fnRef.current = fn
  const optsRef = useRef(options)
  optsRef.current = options

  const run = useCallback(async (...args: TArgs): Promise<TResult | undefined> => {
    setSubmitting(true)
    try {
      const result = await fnRef.current(...args)
      optsRef.current.onSuccess?.(result)
      return result
    } catch (e) {
      const error = toApiError(e)
      optsRef.current.onError?.(error.message, error)
      return undefined
    } finally {
      setSubmitting(false)
    }
  }, [])

  return { run, submitting }
}
