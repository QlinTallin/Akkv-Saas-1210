import { View } from '@tarojs/components'

export interface SegmentedOption {
  value: string
  label: string
  badge?: number | string
}

export interface SegmentedProps {
  options: SegmentedOption[]
  value: string
  onChange: (value: string) => void
  className?: string
}

/** 分段控件：客片分类、订单状态筛选、模式切换 */
export function Segmented({ options, value, onChange, className = '' }: SegmentedProps) {
  return (
    <View className={`neu-inset flex items-center gap-1 rounded-xl p-1 ${className}`}>
      {options.map((option) => {
        const active = option.value === value
        return (
          <View
            key={option.value}
            className={[
              'flex-1 rounded-lg py-2 text-center text-[15px] transition-colors',
              active ? 'bg-background font-medium text-primary shadow-sm' : 'text-muted-foreground',
            ].join(' ')}
            onClick={() => onChange(option.value)}
          >
            {option.label}
            {option.badge !== undefined ? <View className="ml-1 inline text-[11px]">{option.badge}</View> : null}
          </View>
        )
      })}
    </View>
  )
}
