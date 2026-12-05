import { View } from '@tarojs/components'
import { api } from '@/api'
import { PageShell } from '@/components/layout/PageShell'
import { useQuery } from '@/hooks/useQuery'
import { EQUIPMENT_CATEGORY } from '@/shared/constants'
import type { Equipment } from '@/shared/types'

/**
 * 拍摄设备：按类别分组列出全部器材。
 * 首页那张"我们的设备"四宫格只显示前 4 类统计，这里才是完整清单。
 */
export default function EquipmentPage() {
  const { data, loading, error, reload } = useQuery('site', () => api.site())
  const items = data?.equipment ?? []
  const groups = Object.entries(EQUIPMENT_CATEGORY)
    .map(([key, meta]) => ({ key, meta, list: items.filter((e) => e.category === key) }))
    .filter((g) => g.list.length > 0)

  return (
    <PageShell loading={loading && !data} error={error} onRetry={reload} padded={false}>
      <View className="flex flex-col gap-4 px-4 pb-10 pt-4">
        <View className="neu-card p-5">
          <View className="flex flex-row items-center gap-2">
            <View className="i-mdi-camera-iris text-[22px] text-primary" />
            <View className="text-[18px] font-bold text-foreground">我们的设备</View>
          </View>
          <View className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
            共 {items.length} 件器材。机身与镜头按人像/夜景/和风分别配置，外拍灯支持现场补光，漫展现场可加装无线引闪。
          </View>
        </View>

        {groups.map((group) => (
          <View key={group.key} className="flex flex-col gap-2">
            <View className="flex flex-row items-center gap-2 px-1">
              <View className={`${group.meta.icon} text-[18px] text-primary`} />
              <View className="text-[15px] font-semibold text-foreground">{group.meta.label}</View>
              <View className="text-[12px] text-muted-foreground">共 {group.list.length} 件</View>
            </View>
            <View className="neu-card overflow-hidden">
              {group.list.map((item: Equipment, index: number) => (
                <View
                  key={item.id}
                  className={`flex flex-row items-center justify-between px-4 py-3 ${index > 0 ? 'border-t border-border/40' : ''}`}
                >
                  <View className="min-w-0 flex-1">
                    <View className="truncate text-[14px] text-foreground">{item.name}</View>
                    <View className="mt-0.5 text-[12px] text-muted-foreground">{item.brand}</View>
                  </View>
                  <View className="i-mdi-check-circle-outline text-[18px] text-primary/50" />
                </View>
              ))}
            </View>
          </View>
        ))}

        <View className="px-1 text-[12px] leading-relaxed text-muted-foreground/80">
          想指定某台设备拍摄？预约时在备注里说明即可，我们会按档期安排。
        </View>
      </View>
    </PageShell>
  )
}
