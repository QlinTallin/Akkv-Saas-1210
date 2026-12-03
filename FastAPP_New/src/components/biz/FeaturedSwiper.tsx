import { Image, Swiper, SwiperItem, View } from '@tarojs/components'
import { useState } from 'react'
import type { Photo } from '@/shared/types'

export interface FeaturedSwiperProps {
  photos: Photo[]
  onClick?: (photo: Photo) => void
}

/**
 * 精选客片轮播 —— 前后各露 20px 的卡片式轮播。
 * 与旧版一致：h-[62vw] 高、自动播放 4.2s、分类胶囊 + 标题 + "轻点放大欣赏"。
 * 旧版把这段和指示点写在页面里（约 40 行），页面每次重渲染都重建。
 */
export function FeaturedSwiper({ photos, onClick }: FeaturedSwiperProps) {
  const [active, setActive] = useState(0)
  if (photos.length === 0) return null

  return (
    <View>
      <Swiper
        className="h-[62vw]"
        circular
        autoplay
        interval={4200}
        duration={520}
        previousMargin="20px"
        nextMargin="20px"
        onChange={(e) => setActive(e.detail.current)}
      >
        {photos.map((photo) => (
          <SwiperItem key={photo.id}>
            <View
              className="relative mx-1 h-full overflow-hidden rounded-[24px] bg-border/30"
              onClick={() => onClick?.(photo)}
            >
              <Image className="h-full w-full" src={photo.url} mode="aspectFill" lazyLoad />
              <View className="img-overlay absolute inset-0" />
              <View className="absolute inset-x-0 bottom-0 p-4">
                <View className="inline-block rounded-full bg-primary/85 px-3 py-1 text-[15px] text-white">
                  {photo.category}
                </View>
                <View className="mt-1.5 truncate text-[18px] font-semibold text-white">{photo.title}</View>
                <View className="mt-0.5 text-[15px] text-white/70">轻点放大欣赏</View>
              </View>
            </View>
          </SwiperItem>
        ))}
      </Swiper>

      {photos.length > 1 ? (
        <View className="mt-2 flex justify-center gap-1.5">
          {photos.map((photo, index) => (
            <View
              key={photo.id}
              className={`h-2 rounded-full transition-all ${
                index === active ? 'w-6 bg-primary' : 'w-2 bg-muted-foreground/40'
              }`}
            />
          ))}
        </View>
      ) : null}
    </View>
  )
}
