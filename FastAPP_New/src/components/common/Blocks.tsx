import { ScrollView, Text, View } from '@tarojs/components'
import type { PropsWithChildren, ReactNode } from 'react'

export interface SectionProps extends PropsWithChildren {
  title: string
  subtitle?: string
  /** 标题左侧图标（如漫展计划的 icon），与旧版一致 */
  icon?: string
  action?: string
  onAction?: () => void
  className?: string
}

/**
 * 区块：标题 + 可选"全部 >"。
 * 旧版首页把这段结构重复了 4 遍，改一次版式要改四处。
 * 横向内边距由页面容器统一给，Section 自己不加 padding。
 */
export function Section({ title, subtitle, icon, action, onAction, className = '', children }: SectionProps) {
  return (
    <View className={className}>
      <View className="mb-3 flex flex-row items-center justify-between">
        <View className="flex min-w-0 flex-row items-center gap-2">
          {icon ? <View className={`${icon} text-[22px] text-primary`} /> : null}
          <View className="text-[18px] font-bold leading-tight text-foreground">{title}</View>
          {subtitle ? <View className="truncate text-[15px] text-muted-foreground">{subtitle}</View> : null}
        </View>
        {action ? (
          <View className="flex shrink-0 flex-row items-center gap-0.5" onClick={onAction}>
            <View className="text-[15px] text-muted-foreground">{action}</View>
            <View className="i-mdi-chevron-right text-[18px] text-muted-foreground" />
          </View>
        ) : null}
      </View>
      {children}
    </View>
  )
}

export interface HScrollProps extends PropsWithChildren {
  className?: string
  contentClassName?: string
}

/** 横滑容器：套餐卡、漫展卡、品牌卡都用它，统一处理 scroll-x 的宽度塌陷 */
export function HScroll({ className = '', contentClassName = '', children }: HScrollProps) {
  return (
    <ScrollView scrollX enhanced showScrollbar={false} className={`no-scrollbar ${className}`}>
      <View className={`flex flex-row gap-3 pb-2 ${contentClassName}`} style={{ width: 'max-content' }}>
        {children}
      </View>
    </ScrollView>
  )
}

export interface GridProps extends PropsWithChildren {
  cols?: 2 | 3
  className?: string
}

/** 等分网格：设备四宫格、券列表 */
export function Grid({ cols = 2, className = '', children }: GridProps) {
  return <View className={`grid gap-3 ${cols === 2 ? 'grid-cols-2' : 'grid-cols-3'} ${className}`}>{children}</View>
}

export interface FieldRowProps {
  label: string
  value?: ReactNode
  placeholder?: string
  onClick?: () => void
  className?: string
}

/** 只读信息行：详情页的"场地 / 套系 / 人数" */
export function FieldRow({ label, value, placeholder = '未填写', onClick, className = '' }: FieldRowProps) {
  return (
    <View className={`flex items-start justify-between gap-4 py-2 ${className}`} onClick={onClick}>
      <View className="shrink-0 text-[15px] text-muted-foreground">{label}</View>
      <View className="min-w-0 text-right text-[15px] text-foreground">
        {value ?? <Text className="text-muted-foreground/60">{placeholder}</Text>}
      </View>
    </View>
  )
}
