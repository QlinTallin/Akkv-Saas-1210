import { View } from '@tarojs/components'
import type { PropsWithChildren } from 'react'
import { CardSkeleton, Skeleton } from '@/components/ui/Skeleton'
import { EmptyState, ErrorState } from '@/components/common/States'

export interface PageShellProps {
  loading?: boolean
  error?: string | null
  onRetry?: () => void
  empty?: boolean
  emptyTitle?: string
  emptyDescription?: string
  emptyIcon?: string
  skeletonRows?: number
  /** 页面自己控制左右留白时传 false */
  padded?: boolean
  className?: string
}

/**
 * 页面壳 —— 四种状态（加载/失败/空/正常）只在这里写一次。
 * 旧代码每个页面各写一遍 loading + error + 空态，是页面膨胀的主要来源之一。
 */
export function PageShell({
  loading = false,
  error,
  onRetry,
  empty = false,
  emptyTitle = '暂无内容',
  emptyDescription,
  emptyIcon,
  skeletonRows = 4,
  padded = true,
  className = '',
  children,
}: PropsWithChildren<PageShellProps>) {
  if (error) {
    return (
      <View className={`py-16 ${padded ? 'px-6' : ''}`}>
        <ErrorState message={error} onRetry={onRetry} />
      </View>
    )
  }

  if (loading) {
    return (
      <View className={`flex flex-col gap-3 ${padded ? 'px-5' : ''} pt-4`}>
        {skeletonRows > 0 ? (
          Array.from({ length: Math.min(skeletonRows, 6) }).map((_, index) => (
            <Skeleton key={index} rows={2} />
          ))
        ) : (
          <CardSkeleton />
        )}
      </View>
    )
  }

  if (empty) {
    return (
      <View className={`py-16 ${padded ? 'px-6' : ''}`}>
        <EmptyState icon={emptyIcon} title={emptyTitle} description={emptyDescription} />
      </View>
    )
  }

  return <View className={className}>{children}</View>
}
