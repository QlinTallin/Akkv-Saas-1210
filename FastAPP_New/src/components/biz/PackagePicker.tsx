import { View } from '@tarojs/components'
import { Price } from '@/components/ui/Price'
import type { PhotoPackage, Photographer } from '@/shared/types'
import { unitPrice } from '@/shared/pricing'

export interface PackagePickerProps {
  packages: PhotoPackage[]
  selectedId?: string
  /** 当前选的摄影师：不同摄影师同套系价格不同，卡片必须跟着变 */
  photographer: Photographer
  onSelect: (pkg: PhotoPackage) => void
}

/** 套餐单选列表 —— 预约页第三步 */
export function PackagePicker({ packages, selectedId, photographer, onSelect }: PackagePickerProps) {
  return (
    <View className="flex flex-col gap-2">
      {packages.map((pkg) => {
        const active = pkg.id === selectedId
        return (
          <View
            key={pkg.id}
            className={`flex items-center gap-3 rounded-2xl p-3.5 ${active ? '' : 'neu-inset'}`}
            style={
              active
                ? { background: 'rgba(169,78,102,0.10)', border: '1px solid rgba(169,78,102,0.32)' }
                : undefined
            }
            onClick={() => onSelect(pkg)}
          >
            <View
              className={`h-[18px] w-[18px] shrink-0 rounded-full border-2 ${
                active ? 'border-primary bg-primary' : 'border-muted-foreground/30'
              }`}
            />
            <View className="min-w-0 flex-1">
              <View className="flex items-center gap-1.5">
                <View className="truncate text-[15px] font-medium text-foreground">{pkg.name}</View>
                {pkg.perPerson ? (
                  <View className="tag tag-primary shrink-0">按人计</View>
                ) : null}
              </View>
              <View className="mt-0.5 truncate text-[12px] text-muted-foreground">
                {pkg.duration} · {pkg.description}
              </View>
            </View>
            <View className="shrink-0 text-right">
              {pkg.priceByPhotographer ? (
                <View className="text-[10px] leading-none text-muted-foreground">
                  {photographer === 'xiaqi' ? '夏七价' : '青麟价'}
                </View>
              ) : null}
              <Price cents={unitPrice(pkg, photographer)} size="sm" suffix={pkg.perPerson ? '/人' : ''} />
            </View>
          </View>
        )
      })}
    </View>
  )
}
