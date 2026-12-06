import { View } from '@tarojs/components'
import type { ReactNode } from 'react'
import { Price } from '@/components/ui/Price'
import { StatusTag } from '@/components/ui/StatusTag'
import { unreadStudioCount } from '@/lib/order-messages'
import { PHOTOGRAPHER_LABEL, SERVICE_TYPE_LABEL } from '@/shared/constants'
import { FEATURES } from '@/shared/features'
import { formatDate } from '@/shared/format'
import type { Order } from '@/shared/types'

export interface OrderCardProps {
  order: Order
  onClick?: (order: Order) => void
  /** 底部操作区（按钮由页面决定：付款/确认试修/看交付） */
  actions?: ReactNode
  /** 后台用：显示客户信息而不是金额 */
  showCustomer?: boolean
}

/** 订单卡：客户"我的订单"与后台"订单列表"共用，用 showCustomer 切换信息重点 */
export function OrderCard({ order, onClick, actions, showCustomer = false }: OrderCardProps) {
  // 工作室回了消息但客户没进详情页看过 → 卡片上给红点（已读数见 lib/order-messages.ts）
  // 第一阶段客户侧不展示「与工作室沟通」，红点也一并关掉
  const unread = showCustomer || !FEATURES.customerChat ? 0 : unreadStudioCount(order)
  return (
    <View className="neu-card-sm p-4" onClick={() => onClick?.(order)}>
      <View className="flex items-center justify-between">
        <View className="flex flex-row items-center gap-2">
          <View className="text-[12px] text-muted-foreground">{order.orderNo}</View>
          {unread > 0 ? (
            <View className="rounded-full bg-destructive px-2 py-[2px] text-[10px] font-medium leading-none text-white">
              有 {unread} 条新回复
            </View>
          ) : null}
        </View>
        <StatusTag status={order.status} short />
      </View>

      <View className="mt-2 flex items-start justify-between gap-3">
        <View className="min-w-0">
          <View className="truncate text-[15px] font-medium text-foreground">{order.packageName}</View>
          <View className="mt-1 text-[12px] text-muted-foreground">
            {formatDate(order.scheduledDate)} {order.slotStart}-{order.slotEnd} ·{' '}
            {PHOTOGRAPHER_LABEL[order.photographer]} · {SERVICE_TYPE_LABEL[order.serviceType]}
          </View>
          <View className="mt-0.5 truncate text-[12px] text-muted-foreground">
            {order.locationType === 'comic_con' ? '漫展现场' : '外拍'}：{order.locationDetail || '待定'}
          </View>
        </View>
        {showCustomer ? (
          <View className="flex shrink-0 flex-col items-end">
            <View className="text-[12px] text-foreground">{order.contactName}</View>
            <View className="mt-0.5 text-[12px] text-muted-foreground">{order.contactPhone}</View>
          </View>
        ) : (
          <View className="flex shrink-0 flex-col items-end">
            <Price cents={order.totalAmount} size="sm" />
            {order.discountAmount > 0 ? (
              <View className="mt-0.5 text-[11px] text-muted-foreground">已优惠 ¥{order.discountAmount / 100}</View>
            ) : null}
          </View>
        )}
      </View>

      {actions ? <View className="mt-3 flex items-center justify-end gap-2 border-t border-border/50 pt-3">{actions}</View> : null}
    </View>
  )
}
