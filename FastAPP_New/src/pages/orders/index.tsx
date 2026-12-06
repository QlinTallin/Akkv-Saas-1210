import { View } from '@tarojs/components'
import { useDidShow } from '@tarojs/taro'
import { useRef, useState } from 'react'
import { api } from '@/api'
import { PageShell } from '@/components/layout/PageShell'
import { EmptyState } from '@/components/common/States'
import { OrderCard } from '@/components/biz/OrderCard'
import { Segmented } from '@/components/ui/Segmented'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/auth/AuthProvider'
import { invalidate, useQuery } from '@/hooks/useQuery'
import { toast } from '@/lib/feedback'
import { runOrderAction, primaryActionOf } from '@/lib/order-actions'
import { go, goTab, routes } from '@/lib/navigate'
import { ACTION_META, actionsFor } from '@/shared/order-status'
import { ORDER_STATUS_FILTERS } from '@/shared/constants'
import type { OrderAction } from '@/shared/order-status'
import type { OrderStatus } from '@/shared/types'

const OPTIONS = [{ value: 'all', label: '全部' }, ...ORDER_STATUS_FILTERS]

/** 这些错误码说明"当前会话不完整"，页面该给登录/绑定引导，而不是原样显示后端文案 */
const LOGIN_CODES = ['UNAUTHORIZED', 'TOKEN_EXPIRED', 'USER_NOT_FOUND', 'LOGIN_REQUIRED']

/**
 * 我的订单 —— 每张卡直接展开（日期/时段/摄影师/地点/金额都在外面），
 * 并且带上"下一步"按钮，付款、确认收图、复制链接都不必再点进详情。
 *
 * 登录态边界（退出再进来是重灾区）：
 * - 未登录 / 登录失效：只显示登录引导，绝不渲染上一份列表；
 * - 已登录但没绑手机号：后端 403 LOGIN_REQUIRED，这里给"绑定手机号"而不是"先绑定手机号再预约"；
 * - 空白账号：明确说"当前账号没有订单"，换账号就能看到自己的。
 */
export default function OrdersPage() {
  const [status, setStatus] = useState('all')
  const [pending, setPending] = useState<{ id: string; action: OrderAction } | null>(null)
  const { user } = useAuth()
  const { data, loading, error, errorCode, reload } = useQuery(
    `orders:${status}`,
    () => api.orders(status === 'all' ? undefined : (status as OrderStatus)),
    { enabled: Boolean(user) },
  )

  const needsRelogin = Boolean(errorCode && LOGIN_CODES.includes(errorCode))
  const needBind = errorCode === 'LOGIN_REQUIRED' || (Boolean(user) && !user?.phone)

  // 从详情页返回时重新拉列表：详情页会把"已读游标"推到最新，数据不换红点消不掉
  const firstShow = useRef(true)
  useDidShow(() => {
    if (firstShow.current) {
      firstShow.current = false
      return
    }
    if (user) void reload()
  })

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
    <PageShell
      loading={loading && !data && !needsRelogin}
      error={needsRelogin ? null : error}
      onRetry={reload}
      padded={false}
    >
      <View className="sticky top-0 z-10 bg-background px-4 py-3">
        <Segmented options={OPTIONS} value={status} onChange={setStatus} />
      </View>

      {!user || needsRelogin ? (
        <View className="px-6 pt-12">
          <EmptyState
            icon="i-mdi-account-lock-outline"
            title="请先登录"
            description={
              needBind
                ? '当前登录状态不完整（未绑定手机号），登录并绑定手机号后即可查看订单'
                : '登录后查看你的订单'
            }
            action={
              <View className="flex flex-col items-center gap-2">
                <Button variant="primary" onClick={() => go(needBind ? routes.loginBind : routes.login)}>
                  {needBind ? '去绑定手机号' : '登录后查看你的订单'}
                </Button>
                {needBind ? (
                  <Button variant="ghost" size="sm" onClick={() => go(routes.login)}>
                    换账号登录
                  </Button>
                ) : null}
              </View>
            }
          />
        </View>
      ) : (data?.length ?? 0) === 0 ? (
        <View className="px-4 pt-8">
          <EmptyState
            icon="i-mdi-calendar-blank-outline"
            title={status === 'all' ? '当前账号没有订单' : '该状态下没有订单'}
            description={
              status === 'all'
                ? '如果刚换过账号，用下单时的微信或手机号登录；下单后订单会出现在这里'
                : '换个状态看看，或者去预约一场新的拍摄'
            }
            action={
              <Button variant="primary" onClick={() => goTab(routes.booking)}>
                去预约
              </Button>
            }
          />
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
