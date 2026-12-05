import { View } from '@tarojs/components'
import type { PropsWithChildren } from 'react'

export interface CardProps extends PropsWithChildren {
  /** 内凹样式：用于数据块、输入区 */
  inset?: boolean
  className?: string
  onClick?: () => void
}

/** 新拟态卡片：所有块的默认容器，替代散落各页的 .neu-card 拼接 */
export function Card({ children, inset = false, className = '', onClick }: CardProps) {
  return (
    <View className={`${inset ? 'neu-inset' : 'neu-card'} ${className}`} onClick={onClick}>
      {children}
    </View>
  )
}
