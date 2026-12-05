import { View } from '@tarojs/components'
import { EQUIPMENT_CATEGORY } from '@/shared/constants'
import type { Equipment } from '@/shared/types'

export interface EquipmentGridProps {
  items: Equipment[]
  /** 整块可点：旧版就是这么做的（点击进入完整设备清单） */
  onClick?: () => void
}

/**
 * 设备四宫格 —— 按分类聚合计数，而不是逐件列名字。
 * 旧版这个卡片本身是一个 button，下面还有一句"不止一台相机、一盏灯——轻点查看完整设备清单"。
 */
export function EquipmentGrid({ items, onClick }: EquipmentGridProps) {
  const stats = Object.keys(EQUIPMENT_CATEGORY)
    .map((key) => ({ key, count: items.filter((item) => item.category === key).length }))
    .filter((s) => s.count > 0)

  if (stats.length === 0) return null

  return (
    <View className="neu-card flex flex-col gap-4 p-5" onClick={onClick}>
      <View className="flex flex-row items-center justify-between">
        <View className="flex flex-row items-center gap-2">
          <View className="i-mdi-camera-iris text-[22px] text-primary" />
          <View className="text-[18px] font-bold text-foreground">我们的设备</View>
        </View>
        <View className="flex flex-row items-center gap-1">
          <View className="text-[15px] text-muted-foreground">全部</View>
          <View className="i-mdi-chevron-right text-[18px] text-muted-foreground" />
        </View>
      </View>

      <View className="flex flex-row flex-wrap gap-3">
        {stats.map((stat) => {
          const meta = EQUIPMENT_CATEGORY[stat.key]
          return (
            <View
              key={stat.key}
              className="neu-inset flex flex-col items-center gap-1 py-3"
              style={{ width: 'calc(50% - 6px)' }}
            >
              <View className={`${meta.icon} text-[22px] text-primary`} />
              <View className="text-[15px] text-foreground">{meta.label}</View>
              <View className="text-[15px] text-muted-foreground">共 {stat.count} 件</View>
            </View>
          )
        })}
      </View>

      <View className="text-[15px] leading-relaxed text-muted-foreground">
        不止一台相机、一盏灯——轻点查看完整设备清单
      </View>
    </View>
  )
}
