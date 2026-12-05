import { View } from '@tarojs/components'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/Button'

export interface EmptyStateProps {
  icon?: string
  title: string
  description?: string
  action?: ReactNode
  className?: string
}

/** 空态：客片还没拍、还没有订单、没有可用券 */
export function EmptyState({ icon = 'i-mdi-image-outline', title, description, action, className = '' }: EmptyStateProps) {
  return (
    <View className={`flex flex-col items-center justify-center px-6 py-12 ${className}`}>
      <View className={`${icon} h-12 w-12 text-muted-foreground/40`} />
      <View className="mt-3 text-[15px] font-medium text-foreground/80">{title}</View>
      {description ? (
        <View className="mt-1 text-center text-[12px] leading-relaxed text-muted-foreground">{description}</View>
      ) : null}
      {action ? <View className="mt-4">{action}</View> : null}
    </View>
  )
}

export interface ErrorStateProps {
  message: string
  onRetry?: () => void
  className?: string
}

/** 错误态：给可执行的下一步，而不是只显示"加载失败" */
export function ErrorState({ message, onRetry, className = '' }: ErrorStateProps) {
  return (
    <View className={`flex flex-col items-center justify-center px-6 py-12 ${className}`}>
      <View className="i-mdi-cloud-alert-outline h-12 w-12 text-destructive/50" />
      <View className="mt-3 text-center text-[15px] leading-relaxed text-muted-foreground">{message}</View>
      {onRetry ? (
        <Button variant="default" size="sm" className="mt-4" onClick={onRetry}>
          重试
        </Button>
      ) : null}
    </View>
  )
}
