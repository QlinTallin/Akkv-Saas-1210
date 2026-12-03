import { View } from '@tarojs/components'
import type { PropsWithChildren } from 'react'

export interface FillRowProps extends PropsWithChildren {
  /** 每格最小宽度（px）。屏幕放得下几个就几个，剩下的自动换到下一行 —— 保证每行都铺满 */
  min?: number
  gap?: number
  className?: string
}

/**
 * 等分铺满：`repeat(auto-fit, minmax(min, 1fr))`。
 * 旧版这些地方用的是 flex + 固定宽度（品牌卡 104px、分类胶囊自适应文字），
 * 两个品牌时就留出半屏空白 —— 品牌数量是后台可加的，宽度不能写死。
 */
export function FillRow({ min = 88, gap = 8, className = '', children }: FillRowProps) {
  return (
    <View
      className={`grid ${className}`}
      style={{ gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: `${gap}px` }}
    >
      {children}
    </View>
  )
}
