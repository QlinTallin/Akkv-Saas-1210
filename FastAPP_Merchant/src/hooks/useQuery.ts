import { useCallback, useEffect, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'

/**
 * 取数只有一个入口。
 *
 * 旧商家端每个页面自己 useState + useEffect + 手动 setLoading，结果 1561 行的
 * 页面里有 36 个 useState。这里把「加载中 / 出错 / 有数据 / 重试 / 回到页面刷新」
 * 收敛成四个返回值，页面只负责画。
 */
interface Entry {
  at: number
  data: unknown
}

const cache = new Map<string, Entry>()
const listeners = new Set<() => void>()

export function invalidate(prefix?: string) {
  if (!prefix) {
    cache.clear()
  } else {
    for (const key of cache.keys()) {
      if (key.startsWith(prefix)) cache.delete(key)
    }
  }
  listeners.forEach((fn) => fn())
}

export interface QueryState<T> {
  data?: T
  loading: boolean
  error: string | null
  reload: () => void
}

export function useQuery<T>(
  key: string,
  fetcher: () => Promise<T>,
  opts: { enabled?: boolean; ttl?: number; refreshOnFocus?: boolean } = {},
): QueryState<T> {
  const { enabled = true, ttl = 20_000, refreshOnFocus = true } = opts
  const [version, setVersion] = useState(0)
  const [state, setState] = useState<{ data?: T; loading: boolean; error: string | null }>(() => {
    const hit = cache.get(key)
    return hit ? { data: hit.data as T, loading: false, error: null } : { loading: enabled, error: null }
  })
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher

  useEffect(() => {
    const fn = () => setVersion((v) => v + 1)
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  }, [])

  const load = useCallback(
    async (force: boolean) => {
      if (!enabled) return
      const hit = cache.get(key)
      if (!force && hit && Date.now() - hit.at < ttl) {
        setState({ data: hit.data as T, loading: false, error: null })
        return
      }
      setState((s) => ({ ...s, loading: !s.data, error: null }))
      try {
        const data = await fetcherRef.current()
        cache.set(key, { at: Date.now(), data })
        setState({ data, loading: false, error: null })
      } catch (e) {
        setState({ loading: false, error: e instanceof Error ? e.message : '加载失败' })
      }
    },
    [key, enabled, ttl],
  )

  useEffect(() => {
    void load(false)
  }, [load, version])

  useFocusEffect(
    useCallback(() => {
      if (refreshOnFocus) void load(false)
    }, [load, refreshOnFocus]),
  )

  return { ...state, reload: () => void load(true) }
}

/** 写操作：一次只跑一个，跑完自动让相关缓存失效 */
export function useMutation<Args extends unknown[], Result>(
  fn: (...args: Args) => Promise<Result>,
  opts: { onSuccess?: (r: Result) => void; onError?: (message: string) => void; invalidates?: string } = {},
) {
  const [busy, setBusy] = useState(false)
  const run = useCallback(
    async (...args: Args): Promise<Result | undefined> => {
      setBusy(true)
      try {
        const result = await fn(...args)
        if (opts.invalidates) invalidate(opts.invalidates)
        opts.onSuccess?.(result)
        return result
      } catch (e) {
        opts.onError?.(e instanceof Error ? e.message : '操作失败')
        return undefined
      } finally {
        setBusy(false)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fn],
  )
  return { run, busy }
}
