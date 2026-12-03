import { View } from '@tarojs/components'
import { ORDER_STATUS_META } from '@/shared/constants'
import { hintFor } from '@/shared/order-status'
import type { Order, UserRole } from '@/shared/types'

const ICONS: Record<string, string> = {
  pending_deposit: 'i-mdi-cash-sync',
  waiting_shoot: 'i-mdi-camera-outline',
  waiting_retouch: 'i-mdi-image-edit-outline',
  retouch_review: 'i-mdi-image-multiple-outline',
  pending_balance: 'i-mdi-cash-check',
  delivered: 'i-mdi-check-decagram',
  cancelled: 'i-mdi-close-circle-outline',
}

const RING: Record<string, string> = {
  warning: 'bg-secondary',
  primary: 'bg-primary',
  info: 'bg-primary',
  success: 'bg-primary',
  muted: 'bg-muted-foreground/40',
}

export interface OrderStatusCardProps {
  order: Order
  role: UserRole
}

/**
 * 订单状态卡 —— 旧版订单详情的第一个区块：
 * 80px 圆底 + 状态图标 + 状态胶囊 + 一句"现在该做什么"。
 * 之前重构时被简化成一条细进度条，看起来"少了一屏"，这里补回来。
 */
export function OrderStatusCard({ order, role }: OrderStatusCardProps) {
  const meta = ORDER_STATUS_META[order.status]

  return (
    <View className="neu-card flex flex-col items-center gap-3 p-6">
      <View
        className={`glow-breathe flex h-20 w-20 items-center justify-center rounded-full ${RING[meta.tone] ?? 'bg-primary'}`}
        style={{ boxShadow: 'var(--shadow-neu-primary)' }}
      >
        <View className={`${ICONS[order.status] ?? 'i-mdi-information'} text-[30px] text-white`} />
      </View>
      <View className="rounded-full bg-primary/15 px-4 py-1 text-[15px] font-semibold text-primary">{meta.label}</View>
      <View className="text-center text-[15px] leading-relaxed text-muted-foreground">{hintFor(order.status, role)}</View>
    </View>
  )
}
