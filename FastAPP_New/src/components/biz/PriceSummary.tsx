import { View } from '@tarojs/components'
import { Price } from '@/components/ui/Price'
import type { Order } from '@/shared/types'

export interface PriceSummaryProps {
  order: Pick<
    Order,
    | 'packagePrice'
    | 'guestCount'
    | 'discountAmount'
    | 'totalAmount'
    | 'depositAmount'
    | 'balanceAmount'
    | 'paidAmount'
  >
  /** 显示"待付金额"这一行（客户侧需要，后台不需要） */
  showUnpaid?: boolean
}

function Row({
  label,
  value,
  strong,
  tone,
}: {
  label: string
  value: string
  strong?: boolean
  tone?: 'primary' | 'muted'
}) {
  return (
    <View className="flex items-center justify-between py-1">
      <View className={`text-[12px] ${strong ? 'text-foreground' : 'text-muted-foreground'}`}>{label}</View>
      <View
        className={[
          'text-[15px]',
          strong ? 'font-semibold' : '',
          tone === 'primary' ? 'text-primary' : tone === 'muted' ? 'text-muted-foreground' : 'text-foreground',
        ].join(' ')}
      >
        {value}
      </View>
    </View>
  )
}

/**
 * 费用明细 —— 金额规则全部来自 shared/pricing，
 * 组件只负责排版，不做任何计算。
 */
export function PriceSummary({ order, showUnpaid = true }: PriceSummaryProps) {
  const lines: { label: string; value: number }[] = [
    {
      label: order.guestCount > 1 ? `套餐 ${order.packagePrice / 100} × ${order.guestCount} 人` : '套餐价',
      value: order.packagePrice * order.guestCount,
    },
  ]
  if (order.discountAmount > 0) lines.push({ label: '优惠抵扣', value: -order.discountAmount })

  const unpaid = Math.max(order.totalAmount - order.paidAmount, 0)

  return (
    <View>
      {lines.map((line) => (
        <Row
          key={line.label}
          label={line.label}
          value={`${line.value < 0 ? '-' : ''}¥${Math.abs(line.value) / 100}`}
          tone={line.value < 0 ? 'primary' : undefined}
        />
      ))}

      <View className="my-1 h-px bg-border/60" />

      <View className="flex items-center justify-between py-1">
        <View className="text-[12px] text-muted-foreground">应收合计</View>
        <Price cents={order.totalAmount} size="sm" />
      </View>
      <Row label="定金（下单支付）" value={`¥${order.depositAmount / 100}`} />
      <Row label="尾款（交付前支付）" value={`¥${order.balanceAmount / 100}`} />

      {order.paidAmount > 0 ? (
        <Row label="已付" value={`¥${order.paidAmount / 100}`} tone="muted" />
      ) : null}

      {showUnpaid && unpaid > 0 ? (
        <View className="mt-1">
          <Row label="待付" value={`¥${unpaid / 100}`} strong tone="primary" />
        </View>
      ) : null}
    </View>
  )
}
