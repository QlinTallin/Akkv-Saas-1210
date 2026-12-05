import { Image, View } from '@tarojs/components'
import type { Photo, Studio } from '@/shared/types'

export interface HeroBannerProps {
  studio: Studio
  photo?: Photo
}

/**
 * 首页头图 —— 一张圆角卡片，不是通栏。
 * 旧版是页面里 30 行内联 JSX（LazyImage + img-overlay + 三个文字层），
 * 现在只保留「名字 / 标语 / 两个胶囊」，文案全部来自后端 site.studio。
 */
export function HeroBanner({ studio, photo }: HeroBannerProps) {
  return (
    <View
      className="relative overflow-hidden rounded-[28px]"
      style={{ height: '54vw', boxShadow: 'var(--shadow-neu)' }}
    >
      {photo ? (
        <Image className="h-full w-full" src={photo.url} mode="aspectFill" />
      ) : (
        <View className="h-full w-full bg-primary/15" />
      )}
      <View className="img-overlay absolute inset-0" />

      <View className="absolute inset-x-0 bottom-0 flex flex-col p-5">
        <View className="text-[22px] font-bold leading-tight text-white">{studio.name}</View>
        <View className="mt-1 text-[15px] leading-snug text-white/85">{studio.tagline}</View>
        <View className="mt-3 flex flex-wrap items-center gap-2">
          <View className="rounded-full bg-white/20 px-3 py-1 text-[15px] text-white">{studio.mode}</View>
          <View className="rounded-full bg-white/20 px-3 py-1 text-[15px] text-white">EST. {studio.foundedYear}</View>
        </View>
      </View>
    </View>
  )
}
