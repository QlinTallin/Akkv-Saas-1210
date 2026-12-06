import { View } from '@tarojs/components'
import Taro, { useRouter } from '@tarojs/taro'
import { useState } from 'react'
import { api } from '@/api'
import { USE_MOCK } from '@/api/http'
import { PageShell } from '@/components/layout/PageShell'
import { OrderStagePanel } from '@/components/biz/OrderStagePanel'
import { OrderStatusCard } from '@/components/biz/OrderStatusCard'
import { PriceSummary } from '@/components/biz/PriceSummary'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { FormSection } from '@/components/ui/FormSection'
import { Sheet } from '@/components/ui/Sheet'
import { useMutation, useQuery } from '@/hooks/useQuery'
import { canRespondDeadline, deadlineMeta, fmtMd, fmtWhen, overdueDays } from '@/lib/deadline'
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

  // ---- 交期承诺：客户确认 / 申请改期（双向确认里的客户半边）----
  const [changeOpen, setChangeOpen] = useState(false)
  const [changeNote, setChangeNote] = useState('')
  const acceptPromise = useMutation(() => api.acceptPromise(id), {
    onSuccess: () => {
      toast.success('已确认交期')
      void reload()
    },
    onError: (message) => toast.error(message),
  })
  const changePromise = useMutation(() => api.requestPromiseChange(id, changeNote.trim()), {
    onSuccess: () => {
      setChangeOpen(false)
      setChangeNote('')
      toast.success('已提交，等工作室确认')
      void reload()
    },
    onError: (message) => toast.error(message),
  })
  async function submitChange() {
    if (!changeNote.trim()) {
      toast.error('请写一句想改到什么时候')
      return
    }
    await changePromise.run()
  }

  const actions = order ? actionsFor(order.status, 'customer') : []
  const primary = actions.find((a) => ACTION_META[a].primary)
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

          {/* 交期承诺：工作室确认日期 → 客户点确认；双方都点了才算"说好" */}
          <FormSection
            title="交期承诺"
            subtitle="工作室确认交图日期后，需要你点一下「确认接受」"
            extra={<Badge tone={deadlineMeta(order.deadlineState).tone}>{deadlineMeta(order.deadlineState).label}</Badge>}
          >
            <View className="flex flex-col gap-3">
              <View className="flex flex-row items-center justify-between gap-3">
                <View className="shrink-0 text-[12px] text-muted-foreground">承诺交付</View>
                <View className="min-w-0 flex-1 text-right text-[13px] font-medium text-foreground">
                  {order.deliverDeadline ? `${fmtMd(order.deliverDeadline)} 前交付` : '工作室还没确认'}
                </View>
              </View>
              {order.selectDeadline ? (
                <View className="flex flex-row items-center justify-between">
                  <View className="text-[12px] text-muted-foreground">选图截止</View>
                  <View className="text-[12px] text-foreground/80">{fmtMd(order.selectDeadline)}</View>
                </View>
              ) : null}
              {order.acceptedAt ? (
                <View className="text-[12px] text-success">
                  已确认 · {fmtWhen(order.acceptedAt)}
                </View>
              ) : null}
              {order.promiseChangeAt ? (
                <View className="text-[12px] text-warning">已提交改期申请，等工作室给出新日期</View>
              ) : null}
              {overdueDays(order) > 0 || order.deadlineState === 'overdue' ? (
                <View className="rounded-xl bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
                  已超期{overdueDays(order) > 0 ? ` ${overdueDays(order)} 天` : ''}，请联系工作室确认进度
                </View>
              ) : null}
              {canRespondDeadline(order) && !order.acceptedAt ? (
                <Button
                  variant="primary"
                  block
                  loading={acceptPromise.submitting}
                  onClick={() => void acceptPromise.run()}
                >
                  确认接受交期
                </Button>
              ) : null}
              {canRespondDeadline(order) ? (
                <Button variant="default" block onClick={() => setChangeOpen(true)}>
                  申请改期
                </Button>
              ) : null}
            </View>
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
                <View className="text-[11px] text-muted-foreground">待付金额</View>
                <View className="text-[18px] font-semibold text-primary">
                  {formatMoney(Math.max(0, order.totalAmount - order.paidAmount))}
                </View>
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

          <Sheet
            open={changeOpen}
            title="申请改期"
            subtitle="写清希望改到什么时候、为什么，工作室会重新确认并通知你"
            onClose={() => setChangeOpen(false)}
            footer={
              <View className="flex flex-row gap-3">
                <View className="flex-1">
                  <Button block onClick={() => setChangeOpen(false)}>
                    取消
                  </Button>
                </View>
                <View className="flex-1">
                  <Button variant="primary" block loading={changePromise.submitting} onClick={() => void submitChange()}>
                    提交
                  </Button>
                </View>
              </View>
            }
          >
            <Field
              label="想改到什么时候 / 原因"
              value={changeNote}
              onChange={setChangeNote}
              multiline
              maxlength={500}
              placeholder="例如：12-26 那周出差，能否提前到 12-24 前交付？"
              hint={`${changeNote.trim().length}/500`}
            />
          </Sheet>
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
