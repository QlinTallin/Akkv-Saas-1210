import { View } from '@tarojs/components'
import { Price } from '@/components/ui/Price'
import { formatMoney } from '@/shared/format'
import type { PhotoPackage } from '@/shared/types'

export interface PackageCardProps {
  item: PhotoPackage
  width?: number
  onSelect?: (item: PhotoPackage) => void
}

/**
 * 套餐卡：首页横滑 & 预约页选择共用。
 * 结构固定为「标签 → 名称 → 短介绍（固定两行高）→ 时长 | 价格」，
 * 介绍由后端下发（Windows 后台可改），前端只负责不把它撑变形：
 * 一句话介绍再长，价格那一行也永远贴着卡片右下角，横滑一排看着是对齐的。
 */
export function PackageCard({ item, width = 270, onSelect }: PackageCardProps) {
  const altPrice = item.priceByPhotographer?.xiaqi

  return (
    <View
      className="neu-card-sm flex shrink-0 flex-col p-4"
      style={{ width: `${width}px` }}
      onClick={() => onSelect?.(item)}
    >
      {item.tags.length > 0 ? (
        <View className="flex flex-wrap gap-1.5">
          {item.tags.slice(0, 3).map((tag) => (
            <View key={tag} className="rounded-full bg-secondary/10 px-2.5 py-1 text-[15px] text-secondary">
              {tag}
            </View>
          ))}
        </View>
      ) : null}

      <View className="mt-2 text-[18px] font-bold text-foreground">{item.name}</View>
      <View className="mt-1 text-[15px] leading-relaxed text-muted-foreground" style={{ minHeight: 42 }}>
        {item.description}
      </View>

      <View className="mt-auto flex flex-row items-end justify-between gap-2 pt-3">
        <View className="shrink-0 text-[15px] text-muted-foreground">{item.duration}</View>
        <View className="flex flex-row items-baseline justify-end gap-1">
          <Price cents={item.price} size="md" />
          {altPrice ? <View className="text-[15px] text-primary/55">/ {formatMoney(altPrice)}</View> : null}
          {item.perPerson ? <View className="text-[15px] text-primary/70">/人</View> : null}
        </View>
      </View>
    </View>
  )
}
