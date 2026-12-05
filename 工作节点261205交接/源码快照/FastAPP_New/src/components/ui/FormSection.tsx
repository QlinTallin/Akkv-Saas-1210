import { View } from '@tarojs/components'
import type { PropsWithChildren, ReactNode } from 'react'

export interface FormSectionProps extends PropsWithChildren {
  title: string
  subtitle?: string
  extra?: ReactNode
  className?: string
}

/** 表单分组：预约页、反馈页、后台编辑页共用 */
export function FormSection({ title, subtitle, extra, className = '', children }: FormSectionProps) {
  return (
    <View className={className}>
      <View className="mb-2 flex items-end justify-between">
        <View className="min-w-0">
          <View className="text-[15px] font-medium text-foreground">{title}</View>
          {subtitle ? <View className="mt-0.5 text-[12px] text-muted-foreground">{subtitle}</View> : null}
        </View>
        {extra}
      </View>
      <View className="neu-card p-4">{children}</View>
    </View>
  )
}
