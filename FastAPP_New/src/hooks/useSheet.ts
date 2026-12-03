import { useCallback, useState } from 'react'

/**
 * 弹层开关。旧代码 8 处手搓 `visible + 字段态 + 提交逻辑`，
 * 现在只留一个开关 + 一份载荷，弹层内容由调用处决定。
 */
export function useSheet<T = void>() {
  const [open, setOpen] = useState(false)
  const [payload, setPayload] = useState<T | null>(null)

  const show = useCallback((value?: T) => {
    setPayload((value ?? null) as T | null)
    setOpen(true)
  }, [])

  const hide = useCallback(() => {
    setOpen(false)
  }, [])

  const toggle = useCallback((value?: T) => {
    setOpen((prev) => {
      if (!prev) setPayload((value ?? null) as T | null)
      return !prev
    })
  }, [])

  return { open, payload, show, hide, toggle }
}
