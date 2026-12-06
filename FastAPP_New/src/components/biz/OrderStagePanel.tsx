import { View } from '@tarojs/components'
import { ORDER_STATUS_META, ORDER_STATUS_ORDER } from '@/shared/constants'
import type { Order } from '@/shared/types'

export interface OrderStagePanelProps {
  order: Order
}

/** 拷贝完成（含）之后订单已经进入交付段，阶段条不再回显「策划/拍摄」等前段步骤 */
const COPY_DONE_STEP = ORDER_STATUS_META.copied.step

/**
 * 进度条 —— 只负责"走到第几步"，文案与动作都在别处：
 * 状态标题/提示在 OrderStatusCard，按钮在订单详情页底部操作栏。
 * 规则：
 * - cancelled 只显示「已取消」，不画进度；
 * - 从「拷贝完成」开始只保留后半程（拷贝完成 → 已交付），客户不会在成片阶段还看到策划步骤；
 * - 首尾两端的连接线不画，避免左侧/右侧悬空一截。
 */
export function OrderStagePanel({ order }: OrderStagePanelProps) {
  const current = ORDER_STATUS_META[order.status].step

  if (order.status === 'cancelled') {
    return (
      <View className="flex flex-row items-center justify-center py-1">
        <View className="rounded-full bg-border/50 px-3 py-1 text-[11px] text-muted-foreground">已取消</View>
      </View>
    )
  }

  const visible =
    current >= COPY_DONE_STEP
      ? ORDER_STATUS_ORDER.filter((status) => ORDER_STATUS_META[status].step >= COPY_DONE_STEP)
      : ORDER_STATUS_ORDER

  return (
    <View className="flex flex-row items-start justify-between px-1">
      {visible.map((status, index) => {
        const meta = ORDER_STATUS_META[status]
        const done = meta.step < current
        const active = meta.step === current
        const isFirst = index === 0
        const isLast = index === visible.length - 1
        return (
          <View key={status} className="flex flex-1 flex-col items-center">
            <View className="flex w-full flex-row items-center">
              {isFirst ? (
                <View className="h-[2px] flex-1 bg-transparent" />
              ) : (
                <View className={`h-[2px] flex-1 ${meta.step <= current ? 'bg-primary/40' : 'bg-border'}`} />
              )}
              <View
                className={[
                  'h-2.5 w-2.5 shrink-0 rounded-full',
                  active ? 'bg-primary ring-4 ring-primary/15' : done ? 'bg-primary/60' : 'bg-border',
                ].join(' ')}
              />
              {isLast ? (
                <View className="h-[2px] flex-1 bg-transparent" />
              ) : (
                <View className={`h-[2px] flex-1 ${meta.step < current ? 'bg-primary/40' : 'bg-border'}`} />
              )}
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
