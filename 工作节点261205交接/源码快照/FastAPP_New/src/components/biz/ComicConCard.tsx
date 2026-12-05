import { Image, View } from '@tarojs/components'
import { COMIC_STATUS_META } from '@/shared/constants'
import { todayStr } from '@/shared/format'
import type { ComicCon, ComicConStatus } from '@/shared/types'

/** 11-28 这种短日期，窄卡里一行放得下 */
function shortDate(date: string): string {
  return date.slice(5).replace('-', '.')
}

export function comicConStatus(item: ComicCon): ComicConStatus {
  const today = todayStr()
  if (today < item.startDate) return 'upcoming'
  if (today > item.endDate) return 'ended'
  return 'ongoing'
}

export interface ComicConCardProps {
  item: ComicCon
  onClick?: (item: ComicCon) => void
}

/**
 * 漫展卡 —— 旧版的窄卡（96px 宽 + 130px 封面），横滑排列，一屏能看四五场。
 * 日期固定两行（开始日 / 结束日），避免 1 天展与 3 天展把排版撑乱。
 * 状态由日期推导，不由后端字段决定（避免"已结束还显示待开始"）。
 */
export function ComicConCard({ item, onClick }: ComicConCardProps) {
  const status = comicConStatus(item)
  const meta = COMIC_STATUS_META[status]
  // 兼容：老数据只有 cover_url；新数据第一张宣传图会回填 cover_url，但接口里 media 才是权威列表
  const cover = item.coverUrl || item.media?.[0]?.url || ''
  const mediaCount = item.media?.length ?? 0

  return (
    <View className="neu-card-sm w-[96px] shrink-0 overflow-hidden" onClick={() => onClick?.(item)}>
      <View className="flex flex-col gap-1 p-1.5">
        <View className="relative h-[130px] w-full overflow-hidden rounded-md bg-border/40">
          {cover ? (
            <Image className="h-full w-full" src={cover} mode="aspectFill" lazyLoad />
          ) : (
            <View className="flex h-full w-full items-center justify-center">
              <View className="i-mdi-image-off-outline text-[22px] text-muted-foreground" />
            </View>
          )}
          <View
            className={`absolute bottom-1 left-1 flex flex-row items-center gap-0.5 rounded-full px-1 py-0.5 ${meta.cls}`}
          >
            <View className={`${meta.icon} text-[9px]`} />
            <View className="text-[9px] leading-none">{meta.label}</View>
          </View>
          {mediaCount > 1 ? (
            <View className="absolute right-1 top-1 flex flex-row items-center gap-0.5 rounded-full bg-black/45 px-1 py-0.5 text-white">
              <View className="i-mdi-image-multiple text-[9px]" />
              <View className="text-[9px] leading-none">{mediaCount}</View>
            </View>
          ) : null}
        </View>

        <View className="truncate text-[12px] font-bold text-foreground">{item.name}</View>

        <View className="flex flex-row items-center gap-0.5">
          <View className="i-mdi-calendar-range shrink-0 text-[10px] text-primary" />
          <View className="text-[9px] leading-[14px] text-muted-foreground" style={{ whiteSpace: 'nowrap' }}>
            {shortDate(item.startDate)}–{shortDate(item.endDate)}
          </View>
        </View>

        {item.location ? (
          <View className="flex flex-row items-center gap-0.5">
            <View className="i-mdi-map-marker-outline text-[10px] text-primary" />
            <View className="truncate text-[9px] text-muted-foreground">{item.location}</View>
          </View>
        ) : null}
      </View>
    </View>
  )
}
