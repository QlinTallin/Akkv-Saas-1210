import { View } from '@tarojs/components'

const SIZES = {
  sm: 'h-4 w-4 border-2',
  md: 'h-5 w-5 border-2',
  lg: 'h-8 w-8 border-[3px]',
} as const

export interface SpinnerProps {
  size?: keyof typeof SIZES
  className?: string
}

/** 转圈：只在按钮内和页面首次加载时用，列表刷新用 Skeleton */
export function Spinner({ size = 'md', className = '' }: SpinnerProps) {
  return <View className={`animate-spin rounded-full border-primary/25 border-t-primary ${SIZES[size]} ${className}`} />
}
