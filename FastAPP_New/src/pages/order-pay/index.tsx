import { View } from '@tarojs/components'
import Taro, { useRouter } from '@tarojs/taro'
import { api } from '@/api'
import { USE_MOCK } from '@/api/http'
import { PageShell } from '@/components/layout/PageShell'
import { OrderStagePanel } from '@/components/biz/OrderStagePanel'
import { OrderStatusCard } from '@/components/biz/OrderStatusCard'
import { PriceSummary } from '@/components/biz/PriceSummary'
import { Button } from '@/components/ui/Button'
import { FormSection } from '@/components/ui/FormSection'
import { useMutation, useQuery } from '@/hooks/useQuery'
import { copyText, toast } from '@/lib/feedback'
import { runOrderAction } from '@/lib/order-actions'
import { formatDate, formatDateTime, formatMoney } from '@/shared/format'
import { ACTION_META, actionsFor } from '@/shared/order-status'
import type { OrderAction } from '@/shared/order-status'
import type { Order } from '@/shared/types'

/**
 * 订单详情 + 支付
 * 结构对齐旧版：状态卡（大圆图标 + 状态胶囊 + 一句提示）→ 六态进度 → 预约信息 → 费用 → 试修图 / 成片。
 * 差异：动作按钮收进底部固定栏（旧版散落在 6 段 JSX 里，且每段各自判断权限）。
 */
export default function OrderPayPage() {
  const router = useRouter()
  const id = router.params.id ?? router.params.order_id ?? ''
  const { data: order, loading, error, reload } = useQuery(`order:${id}`, () => api.order(id), {
    enabled: Boolean(id),
  })

  const act = useMutation((action: OrderAction) => (order ? runOrderAction(action, order) : Promise.resolve(null)), {
    onSuccess: () => void reload(),
    onError: (message) => toast.error(message),
  })

  const actions = order ? actionsFor(order.status, 'customer') : []
  const primary = actions.find((a) => ACTION_META[a].primary)
  /**
   * 底栏金额必须跟"当前这一步要付什么"一致：
   * 待付定金 → 定金 − 已付；待付尾款 → 全款 − 已付；其它阶段 → 该阶段不收款，显示 0。
   */
  const dueMeta = (() => {
    if (!order) return { label: '待付金额', amount: 0 }
    const paid = order.paidAmount || 0
    if (order.status === 'pending_deposit') {
      const deposit = order.depositAmount ?? Math.ceil((order.totalAmount * 30) / 100)
      return { label: '待付定金', amount: Math.max(0, deposit - paid) }
    }
    if (order.status === 'pending_balance') {
      return { label: '待付尾款', amount: Math.max(0, order.totalAmount - paid) }
    }
    return { label: '待付金额', amount: 0 }
  })()

  const secondary = actions.filter((a) => a !== primary)

  if (!id) {
    return (
      <PageShell empty emptyTitle="订单不存在" emptyDescription="请从「我的订单」重新进入">
        <View />
      </PageShell>
    )
  }

  return (
    <PageShell loading={loading} error={error} onRetry={reload} padded={false}>
      {order ? (
        <View className="flex flex-col gap-4 px-4 pb-32 pt-4">
          <OrderStatusCard order={order} role="customer" />

          <View className="neu-card p-4">
            <OrderStagePanel order={order} />
          </View>

          <FormSection title="预约信息" extra={<View className="text-[12px] text-muted-foreground">{order.orderNo}</View>}>
            <InfoRow label="套餐" value={order.packageName} />
            <InfoRow label="日期" value={`${formatDate(order.scheduledDate)} ${order.slotStart}-${order.slotEnd}`} />
            <InfoRow
              label={order.locationType === 'comic_con' ? '漫展地点' : '拍摄地点'}
              value={order.locationDetail || (order.locationType === 'comic_con' ? '漫展现场' : '外拍')}
            />
            <InfoRow label="摄影师" value={order.photographer === 'xiaqi' ? '夏七' : '青麟'} />
            <InfoRow label="联系人" value={`${order.contactName} · ${order.contactPhone}`} />
            <InfoRow label="下单时间" value={formatDateTime(order.createdAt)} />
            {order.note ? <InfoRow label="拍摄想法" value={order.note} /> : null}
          </FormSection>

          <FormSection title="费用">
            <PriceSummary order={order} />
          </FormSection>

          {order.retouchImages && order.retouchImages.length > 0 ? (
            <FormSection title="试修图" subtitle="点开看大图，确认后进入尾款">
              <View className="flex flex-row gap-2">
                {order.retouchImages.map((url) => (
                  <View
                    key={url}
                    className="h-20 w-20 shrink-0 rounded-xl bg-border/40"
                    onClick={() => Taro.previewImage({ current: url, urls: order.retouchImages ?? [] })}
                  />
                ))}
              </View>
            </FormSection>
          ) : null}

          {order.downloadUrl ? (
            <FormSection title="成片下载" subtitle="链接 30 天有效，建议转存网盘">
              <View className="break-all text-[12px] text-primary" onClick={() => copyText(order.downloadUrl ?? '')}>
                {order.downloadUrl}
              </View>
            </FormSection>
          ) : null}

          <View className="bottom-bar" style={{ paddingLeft: 16, paddingRight: 16 }}>
            <View className="flex flex-row items-center justify-between gap-3">
              <View className="min-w-0">
                <View className="text-[11px] text-muted-foreground">{dueMeta.label}</View>
                <View className="text-[18px] font-semibold text-primary">{formatMoney(dueMeta.amount)}</View>
              </View>
              <View className="flex flex-row items-center gap-2">
                {secondary.map((action) => (
                  <Button key={action} size="sm" variant="ghost" onClick={() => act.run(action)}>
                    {ACTION_META[action].label}
                  </Button>
                ))}
                {primary ? (
                  <Button
                    variant="primary"
                    loading={act.submitting}
                    onClick={() => act.run(primary)}
                  >
                    {ACTION_META[primary].label}
                  </Button>
                ) : null}
              </View>
            </View>
          </View>
        </View>
      ) : null}
    </PageShell>
  )
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex flex-row items-start justify-between gap-4">
      <View className="shrink-0 text-[12px] text-muted-foreground">{label}</View>
      <View className="min-w-0 flex-1 text-right text-[12px] text-foreground">{value}</View>
    </View>
  )
}
