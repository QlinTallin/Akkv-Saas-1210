import { View } from '@tarojs/components'
import type { PropsWithChildren } from 'react'

export interface ChipProps extends PropsWithChildren {
  active?: boolean
  className?: string
  onClick?: () => void
}

/** 可选中的胶囊：筛选、套餐分类、时段、摄影师切换 */
export function Chip({ active = false, className = '', children, onClick }: ChipProps) {
  return (
    <View
      className={[
        'inline-flex items-center rounded-full px-3 py-[6px] text-[15px] leading-none',
        active ? 'bg-primary text-white' : 'neu-inset text-muted-foreground',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={onClick}
    >
      {children}
    </View>
  )
}
