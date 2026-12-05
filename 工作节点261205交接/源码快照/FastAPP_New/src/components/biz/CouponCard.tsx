import { View } from '@tarojs/components'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { COUPON_TYPE_LABEL, SERVICE_TYPE_LABEL } from '@/shared/constants'
import { formatDate } from '@/shared/format'
import type { Coupon } from '@/shared/types'

export interface CouponCardProps {
  coupon: Coupon
  onClaim?: (coupon: Coupon) => void
  /** 领取中/核销中禁用按钮 */
  loading?: boolean
}

/**
 * 券卡：左"金额区"右"规则区"。
 * 旧的券组件把"已领取/已使用/已过期"三种状态混在一段三元表达式里，
 * 这里先算出状态再渲染。
 */
export function CouponCard({ coupon, onClaim, loading = false }: CouponCardProps) {
  const expired = coupon.validTo < formatDate(new Date().toISOString())
  const state = coupon.used ? 'used' : coupon.claimed ? 'claimed' : expired ? 'expired' : 'available'

  return (
    <View className="neu-card-sm flex overflow-hidden">
      <View className="flex w-[92px] shrink-0 flex-col items-center justify-center py-4" style={{ background: 'rgba(169,78,102,0.08)' }}>
        {coupon.type === 'amount' ? (
          <>
            <View className="text-[22px] font-semibold leading-none text-primary">¥{coupon.value / 100}</View>
            <View className="mt-1 text-[11px] text-primary/70">立减</View>
          </>
        ) : (
          <>
            <View className="text-[22px] font-semibold leading-none text-primary">{coupon.value / 10}</View>
            <View className="mt-1 text-[11px] text-primary/70">折</View>
          </>
        )}
      </View>

      <View className="min-w-0 flex-1 p-3">
        <View className="flex items-center gap-1.5">
          <View className="truncate text-[15px] font-medium text-foreground">{coupon.name}</View>
          <Badge tone="muted">{COUPON_TYPE_LABEL[coupon.type]}</Badge>
        </View>
        <View className="mt-1 text-[12px] text-muted-foreground">
          {coupon.minAmount > 0 ? `满 ¥${coupon.minAmount / 100} 可用` : '无门槛'} ·{' '}
          {coupon.targetType === 'all' ? '全部套系' : SERVICE_TYPE_LABEL[coupon.targetType]}
        </View>
        <View className="mt-0.5 text-[12px] text-muted-foreground">有效期至 {formatDate(coupon.validTo)}</View>
        <View className="mt-2 flex justify-end">
          {state === 'available' ? (
            <Button size="sm" variant="primary" loading={loading} onClick={() => onClaim?.(coupon)}>
              领取
            </Button>
          ) : (
            <Button size="sm" variant="ghost" disabled>
              {state === 'used' ? '已使用' : state === 'claimed' ? '已领取' : '已过期'}
            </Button>
          )}
        </View>
      </View>
    </View>
  )
}
