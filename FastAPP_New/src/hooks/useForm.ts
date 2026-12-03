import { useCallback, useState } from 'react'

export type FormErrors = Record<string, string>

export interface UseFormOptions<T> {
  initial: T
  /** 返回空对象表示校验通过 */
  validate?: (values: T) => FormErrors
  onSubmit?: (values: T) => Promise<void> | void
}

/**
 * 表单状态。一个字段一个 useState 是旧代码 19~36 个 useState 的来源，
 * 换成 values 对象 + set(key, value) 之后，页面上不再出现 useState。
 */
export function useForm<T extends object>({ initial, validate, onSubmit }: UseFormOptions<T>) {
  const [values, setValues] = useState<T>(initial)
  const [errors, setErrors] = useState<FormErrors>({})
  const [submitting, setSubmitting] = useState(false)

  const set = useCallback(<K extends keyof T>(key: K, value: T[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }))
    setErrors((prev) => {
      if (!prev[String(key)]) return prev
      const next = { ...prev }
      delete next[String(key)]
      return next
    })
  }, [])

  const setMany = useCallback((patch: Partial<T>) => {
    setValues((prev) => ({ ...prev, ...patch }))
  }, [])

  const reset = useCallback(() => {
    setValues(initial)
    setErrors({})
  }, [initial])

  /** 通过返回 true，不通过返回 false 并把错误写进 errors */
  const submit = useCallback(async (): Promise<boolean> => {
    const found = validate ? validate(values) : {}
    if (Object.keys(found).length > 0) {
      setErrors(found)
      return false
    }
    setSubmitting(true)
    try {
      await onSubmit?.(values)
      return true
    } finally {
      setSubmitting(false)
    }
  }, [values, validate, onSubmit])

  return {
    values,
    errors,
    submitting,
    set,
    setMany,
    reset,
    submit,
    hasError: Object.keys(errors).length > 0,
  }
}
