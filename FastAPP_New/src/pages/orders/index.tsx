import { View } from '@tarojs/components'
import { useState } from 'react'
import { api } from '@/api'
import { PageShell } from '@/components/layout/PageShell'
import { OrderCard } from '@/components/biz/OrderCard'
import { Segmented } from '@/components/ui/Segmented'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/auth/AuthProvider'
import { invalidate, useQuery } from '@/hooks/useQuery'
import { toast } from '@/lib/feedback'
import { runOrderAction, primaryActionOf } from '@/lib/order-actions'
import { go, routes } from '@/lib/navigate'
import { ACTION_META, actionsFor } from '@/shared/order-status'
import { ORDER_STATUS_FILTERS } from '@/shared/constants'
import type { OrderAction } from '@/shared/order-status'
import type { OrderStatus } from '@/shared/types'

const OPTIONS = [{ value: 'all', label: '全部' }, ...ORDER_STATUS_FILTERS]

/**
 * 我的订单 —— 每张卡直接展开（日期/时段/摄影师/地点/金额都在外面），
 * 并且带上"下一步"按钮，付款、确认收图、复制链接都不必再点进详情。
 */
export default function OrdersPage() {
  const [status, setStatus] = useState('all')
  const [pending, setPending] = useState<{ id: string; action: OrderAction } | null>(null)
  const { user } = useAuth()
  const { data, loading, error, reload } = useQuery(
    `orders:${status}`,
    () => api.orders(status === 'all' ? undefined : (status as OrderStatus)),
    { enabled: Boolean(user) },
  )

  const act = async (id: string, action: OrderAction) => {
    const order = (data ?? []).find((o) => o.id === id)
    if (!order) return
    setPending({ id, action })
    try {
      await runOrderAction(action, order)
      invalidate('orders')
      await reload()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '操作失败')
    } finally {
      setPending(null)
    }
  }

  return (
    <PageShell loading={loading && !data} error={error} onRetry={reload} padded={false}>
      <View className="sticky top-0 z-10 bg-background px-4 py-3">
        <Segmented options={OPTIONS} value={status} onChange={setStatus} />
      </View>

      {!user ? (
        <View className="px-4 pb-10 pt-6">
          <Button variant="primary" block onClick={() => go(routes.login)}>
            登录后查看订单
          </Button>
        </View>
      ) : (data?.length ?? 0) === 0 ? (
        <View className="px-4 pt-8">
          <PageShell
            empty
            emptyIcon="i-mdi-calendar-blank-outline"
            emptyTitle={status === 'all' ? '还没有订单' : '该状态下没有订单'}
            emptyDescription="挑一个喜欢的套系，我们现场见"
          >
            <View />
          </PageShell>
        </View>
      ) : (
        <View className="flex flex-col gap-3 px-4 pb-10 pt-1">
          {(data ?? []).map((order) => {
            const next = primaryActionOf(actionsFor(order.status, 'customer'))
            return (
              <OrderCard
                key={order.id}
                order={order}
                onClick={() => go(routes.orderPay(order.id))}
                actions={
                  next ? (
                    <Button
                      size="sm"
                      variant="primary"
                      loading={pending?.id === order.id && pending.action === next}
                      onClick={() => void act(order.id, next)}
                    >
                      {ACTION_META[next].label}
                    </Button>
                  ) : null
                }
              />
            )
          })}
        </View>
      )}
    </PageShell>
  )
}
