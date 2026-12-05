import { View } from '@tarojs/components'
import { useState } from 'react'
import { api } from '@/api'
import { PageShell } from '@/components/layout/PageShell'
import { CouponCard } from '@/components/biz/CouponCard'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { Segmented } from '@/components/ui/Segmented'
import { invalidate, useMutation, useQuery } from '@/hooks/useQuery'
import { toast } from '@/lib/feedback'
import type { Coupon } from '@/shared/types'

const TABS = [
  { value: 'mine', label: '我的券' },
  { value: 'available', label: '可领取' },
]

/** 优惠券：领取、查看、CDK 核销 */
export default function CouponsPage() {
  const [tab, setTab] = useState('mine')
  const [code, setCode] = useState('')
  const { data, loading, error, reload } = useQuery('coupons', () => api.coupons())

  const claim = useMutation((coupon: Coupon) => api.claimCoupon(coupon.id), {
    onSuccess: () => {
      invalidate('coupons')
      toast.success('领取成功')
      void reload()
    },
    onError: (message) => toast.error(message),
  })

  const redeem = useMutation((value: string) => api.redeemCoupon(value), {
    onSuccess: () => {
      toast.success('券码核销成功，下单时自动可用')
      setCode('')
      invalidate('coupons')
      void reload()
    },
    onError: (message) => toast.error(message),
  })

  const list = tab === 'mine' ? (data?.mine ?? []) : (data?.available ?? [])

  return (
    <PageShell loading={loading && !data} error={error} onRetry={reload} padded={false}>
      <View className="flex flex-col gap-4 px-5 pb-10 pt-3">
        <Segmented options={TABS} value={tab} onChange={setTab} />

        <View className="neu-card p-4">
          <View className="text-[15px] font-medium text-foreground">CDK 券码核销</View>
          <View className="mt-2 flex items-end gap-2">
            <View className="flex-1">
              <Field
                value={code}
                onChange={setCode}
                placeholder="输入券码，如 QL2026ABCD"
                maxlength={24}
              />
            </View>
            <Button
              variant="primary"
              loading={redeem.submitting}
              disabled={code.trim().length < 6}
              onClick={() => redeem.run(code.trim())}
              className="mb-4"
            >
              核销
            </Button>
          </View>
        </View>

        {list.length === 0 ? (
          <PageShell
            empty
            emptyIcon="i-mdi-ticket-percent-outline"
            emptyTitle={tab === 'mine' ? '还没有优惠券' : '暂时没有可领的券'}
            emptyDescription={tab === 'mine' ? '去「可领取」看看，或者用券码兑换' : '关注公告，活动期间会放券'}
          >
            <View />
          </PageShell>
        ) : (
          <View className="flex flex-col gap-3">
            {list.map((coupon) => (
              <CouponCard
                key={coupon.id}
                coupon={coupon}
                loading={claim.submitting}
                onClaim={(item) => claim.run(item)}
              />
            ))}
          </View>
        )}
      </View>
    </PageShell>
  )
}
