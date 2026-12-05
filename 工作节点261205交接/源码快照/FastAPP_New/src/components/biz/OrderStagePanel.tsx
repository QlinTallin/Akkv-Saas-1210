import { View } from '@tarojs/components'
import { ORDER_STATUS_META, ORDER_STATUS_ORDER } from '@/shared/constants'
import type { Order } from '@/shared/types'

export interface OrderStagePanelProps {
  order: Order
}

/**
 * 六态进度条 —— 只负责"走到第几步"，文案与动作都在别处：
 * 状态标题/提示在 OrderStatusCard，按钮在订单详情页底部操作栏。
 * 旧版把这条进度写在订单详情页里，和 6 段内联 JSX 混在一起。
 */
export function OrderStagePanel({ order }: OrderStagePanelProps) {
  const current = ORDER_STATUS_META[order.status].step
  if (order.status === 'cancelled') return null

  return (
    <View className="flex flex-row items-start justify-between px-1">
      {ORDER_STATUS_ORDER.map((status) => {
        const meta = ORDER_STATUS_META[status]
        const done = meta.step < current
        const active = meta.step === current
        return (
          <View key={status} className="flex flex-1 flex-col items-center">
            <View className="flex w-full flex-row items-center">
              <View className={`h-[2px] flex-1 ${meta.step <= current ? 'bg-primary/40' : 'bg-border'}`} />
              <View
                className={[
                  'h-2.5 w-2.5 shrink-0 rounded-full',
                  active ? 'bg-primary ring-4 ring-primary/15' : done ? 'bg-primary/60' : 'bg-border',
                ].join(' ')}
              />
              <View className={`h-[2px] flex-1 ${meta.step < current ? 'bg-primary/40' : 'bg-border'}`} />
            </View>
            <View
              className={`mt-1.5 text-center text-[11px] leading-tight ${
                active ? 'font-medium text-primary' : done ? 'text-foreground/60' : 'text-muted-foreground/50'
              }`}
            >
              {meta.short}
            </View>
          </View>
        )
      })}
    </View>
  )
}
