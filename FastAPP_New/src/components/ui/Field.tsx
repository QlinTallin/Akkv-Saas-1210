import { Input, Textarea, View } from '@tarojs/components'
import type { ReactNode } from 'react'

export interface FieldProps {
  label?: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  type?: 'text' | 'number' | 'digit'
  password?: boolean
  multiline?: boolean
  maxlength?: number
  error?: string
  hint?: string
  required?: boolean
  disabled?: boolean
  suffix?: ReactNode
  className?: string
}

/**
 * 表单字段：label + 输入框 + 错误提示。
 * 一个字段一个 useState 的写法在这里被收进 useForm，页面不再出现 useState。
 */
export function Field({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
  password = false,
  multiline = false,
  maxlength = 200,
  error,
  hint,
  required = false,
  disabled = false,
  suffix,
  className = '',
}: FieldProps) {
  const border = error ? 'border-destructive/60' : 'border-transparent'
  return (
    <View className={`mb-4 ${className}`}>
      {label ? (
        <View className="mb-1.5 flex items-center gap-1 text-[15px] text-foreground/80">
          {required ? <View className="i-mdi-asterisk h-3 w-3 text-destructive" /> : null}
          {label}
        </View>
      ) : null}
      <View className={`neu-inset flex items-center gap-2 rounded-xl border px-3 ${border}`}>
        {multiline ? (
          <Textarea
            className="min-h-[84px] w-full bg-transparent py-2 text-[15px] text-foreground"
            value={value}
            placeholder={placeholder}
            placeholderClass="text-muted-foreground/60"
            maxlength={maxlength}
            disabled={disabled}
            onInput={(e) => onChange(e.detail.value)}
          />
        ) : (
          <Input
            className="h-11 min-w-0 flex-1 bg-transparent text-[15px] text-foreground"
            value={value}
            placeholder={placeholder}
            placeholderClass="text-muted-foreground/60"
            type={type}
            password={password}
            maxlength={maxlength}
            disabled={disabled}
            onInput={(e) => onChange(e.detail.value)}
          />
        )}
        {suffix}
      </View>
      {error ? <View className="mt-1 text-[12px] text-destructive">{error}</View> : null}
      {!error && hint ? <View className="mt-1 text-[12px] text-muted-foreground">{hint}</View> : null}
    </View>
  )
}
