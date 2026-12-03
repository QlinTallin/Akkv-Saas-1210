import { Image, View } from '@tarojs/components'
import { FillRow } from '@/components/common/FillRow'
import type { Partner } from '@/shared/types'

export interface BrandCardProps {
  items: Partner[]
  onSelect?: (item: Partner) => void
}

/**
 * 合作品牌 —— 等分铺满的圆形 logo 卡（旧版样式：h-16 圆形底 + 名称 + 分类胶囊）。
 * 品牌数量由 Windows 后台增删，所以宽度交给 FillRow 按屏幕自动等分，
 * 两个就各占一半、三个各占三分之一，永远不留空档。
 */
export function BrandCard({ items, onSelect }: BrandCardProps) {
  if (items.length === 0) return null
  return (
    <FillRow min={96} gap={10}>
      {items.map((item) => (
        <View
          key={item.id}
          className="neu-card-sm flex w-full flex-col items-center gap-2 px-2 py-4"
          onClick={() => onSelect?.(item)}
        >
          <View className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-full bg-secondary/10">
            {item.logoUrl ? (
              <Image className="h-14 w-14" src={item.logoUrl} mode="aspectFit" />
            ) : (
              <View className={`${item.icon?.trim() || 'i-mdi-star-circle'} text-[26px] text-secondary`} />
            )}
          </View>
          <View className="w-full truncate text-center text-[15px] font-semibold text-foreground">{item.name}</View>
          <View className="max-w-full truncate rounded-full bg-muted px-2 py-0.5 text-[12px] text-foreground">
            {item.category}
          </View>
        </View>
      ))}
    </FillRow>
  )
}

/** 通知条 —— 有活动公告时出现在首页顶部 */
export function NoticeBar({ text, onClick }: { text: string; onClick?: () => void }) {
  if (!text) return null
  return (
    <View className="flex items-center gap-2 rounded-xl bg-primary/10 px-3 py-2" onClick={onClick}>
      <View className="i-mdi-bullhorn-outline text-[14px] text-primary" />
      <View className="flex-1 truncate text-[13px] text-primary">{text}</View>
      <View className="i-mdi-chevron-right text-[14px] text-primary/60" />
    </View>
  )
}
