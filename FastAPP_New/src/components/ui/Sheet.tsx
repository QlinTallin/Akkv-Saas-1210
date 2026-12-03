import { ScrollView, View } from '@tarojs/components'
import type { PropsWithChildren, ReactNode } from 'react'

export interface SheetProps extends PropsWithChildren {
  open: boolean
  title?: string
  subtitle?: string
  onClose: () => void
  footer?: ReactNode
  /** 内容区最大高度，默认 62vh */
  maxHeight?: string
}

/**
 * 底部弹层。旧代码里有 8 处手搓 visible + mask + fixed 定位（改签、交付、
 * 重置密码、权限、券码、重命名、编辑时间、微信资料），全部换成这一个。
 */
export function Sheet({ open, title, subtitle, onClose, footer, maxHeight = '62vh', children }: SheetProps) {
  if (!open) return null
  return (
    <View className="fixed inset-0 z-[999]">
      <View className="mask-fade absolute inset-0 bg-black/45" onClick={onClose} />
      <View className="dialog-pop absolute bottom-0 left-0 right-0 rounded-t-[28px] bg-background pb-[env(safe-area-inset-bottom)]">
        {title ? (
          <View className="flex items-start justify-between px-5 pb-3 pt-5">
            <View className="min-w-0">
              <View className="text-[17px] font-semibold text-foreground">{title}</View>
              {subtitle ? <View className="mt-1 text-[12px] leading-snug text-muted-foreground">{subtitle}</View> : null}
            </View>
            <View className="i-mdi-close ml-3 h-5 w-5 shrink-0 text-muted-foreground" onClick={onClose} />
          </View>
        ) : null}
        {/* padding 不要写在 ScrollView 上：webview 渲染模式下不支持，会告警并丢样式 */}
        <ScrollView scrollY style={{ maxHeight }}>
          <View className="px-5 pb-2">{children}</View>
        </ScrollView>
        {footer ? <View className="border-t border-border/60 px-5 py-3">{footer}</View> : null}
      </View>
    </View>
  )
}
