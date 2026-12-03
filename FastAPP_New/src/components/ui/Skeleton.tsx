import { View } from '@tarojs/components'

export interface SkeletonProps {
  /** 行数 */
  rows?: number
  className?: string
  /** 每一行的宽度比例，循环使用 */
  widths?: string[]
}

/** 骨架屏：旧的加载态是白屏，这里给列表和详情一个稳定的占位 */
export function Skeleton({ rows = 3, widths = ['100%', '80%', '95%'], className = '' }: SkeletonProps) {
  return (
    <View className={`flex flex-col gap-2 ${className}`}>
      {Array.from({ length: rows }).map((_, i) => (
        <View
          key={i}
          className="h-4 animate-pulse rounded-lg bg-border/50"
          style={{ width: widths[i % widths.length] }}
        />
      ))}
    </View>
  )
}

/** 卡片骨架：图片 + 两行文字 */
export function CardSkeleton({ className = '' }: { className?: string }) {
  return (
    <View className={`neu-card p-3 ${className}`}>
      <View className="h-40 w-full animate-pulse rounded-xl bg-border/50" />
      <View className="mt-3 h-4 w-2/3 animate-pulse rounded bg-border/50" />
      <View className="mt-2 h-3 w-1/3 animate-pulse rounded bg-border/40" />
    </View>
  )
}
