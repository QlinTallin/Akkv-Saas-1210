import { Image, View } from '@tarojs/components'
import type { Photo } from '@/shared/types'

export interface PhotoGridProps {
  items: Photo[]
  columns?: 2 | 3
  onClick?: (photo: Photo) => void
}

/**
 * 客片瀑布流（两列 + 按真实比例占位）。
 * 比例缺省时用 3:4，避免图片加载前页面跳动。
 */
export function PhotoGrid({ items, columns = 2, onClick }: PhotoGridProps) {
  const buckets: Photo[][] = Array.from({ length: columns }, () => [])
  items.forEach((photo, index) => {
    buckets[index % columns].push(photo)
  })

  return (
    <View className="flex gap-2">
      {buckets.map((column, ci) => (
        <View key={ci} className="flex flex-1 flex-col gap-2">
          {column.map((photo) => {
            const ratio = photo.ratio && photo.ratio > 0 ? photo.ratio : 0.75
            return (
              <View
                key={photo.id}
                className="relative overflow-hidden rounded-xl bg-border/30"
                style={{ paddingBottom: `${(1 / ratio) * 100}%` }}
                onClick={() => onClick?.(photo)}
              >
                <Image
                  className="absolute inset-0 h-full w-full"
                  src={photo.url}
                  mode="aspectFill"
                  lazyLoad
                />
                <View className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/45 to-transparent px-2 pb-1.5 pt-4">
                  <View className="truncate text-[12px] text-white/90">{photo.title}</View>
                </View>
              </View>
            )
          })}
        </View>
      ))}
    </View>
  )
}
