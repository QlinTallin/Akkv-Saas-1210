import { useState } from 'react'
import { Alert, StyleSheet, View } from 'react-native'
import { Button } from '@/components/ui/Button'
import type { IconName } from '@/components/ui/Icon'
import { CopySheet } from './CopySheet'
import { RetouchSheet } from './RetouchSheet'
import { DeliverySheet } from './DeliverySheet'
import { RescheduleSheet } from './RescheduleSheet'
import { api } from '@/api'
import { useMutation } from '@/hooks/useQuery'
import { ACTION, actionsFor, type MerchantAction } from '@/lib/order-status'
import type { Order } from '@/api/types'

/** 按钮上的图标：只给「主要动作」配，避免每个按钮都挂一个图标显得吵 */
const ICON_OF: Partial<Record<MerchantAction, IconName>> = {
  mark_shot: 'camera',
  copy_done: 'photos',
  open_select: 'photos',
  upload_retouch: 'upload',
  send_delivery: 'arrow',
  reschedule: 'schedule',
}

/**
 * 订单上能做什么，全部由状态决定（actionsFor）。
 * 页面不再写 if (status === ...) 的按钮，就不会出现「状态变了按钮还在」。
 */
export function OrderActions({
  order,
  onDone,
  hide,
}: {
  order: Order
  onDone: () => void
  /** 页面别处已经提供了同一个动作的按钮时（比如订单详情的「拍摄计时」卡自带「我已到场，开始计时」），把它从按钮组里去掉，避免同屏两个相同 CTA */
  hide?: MerchantAction[]
}) {
  const [sheet, setSheet] = useState<'retouch' | 'delivery' | 'reschedule' | 'copy' | null>(null)

  const mut = useMutation(
    (action: MerchantAction, payload?: Record<string, unknown>) => api.orderAction(order.id, action, payload),
    {
      invalidates: 'orders',
      onSuccess: () => onDone(),
      onError: (m) => Alert.alert('操作没成功', m),
    },
  )

  const actions = actionsFor(order.status, order.paidAmount, order.totalAmount).filter(
    (a) => !hide?.includes(a),
  )

  /** 线下收款要知道收的是定金还是尾款（和后端 stage 语义一致） */
  function stageOf(): 'deposit' | 'balance' {
    // 只有 pending_deposit 是收定金；pending_balance / retouch_review 都是收尾款
    return order.status === 'pending_deposit' ? 'deposit' : 'balance'
  }

  function press(action: MerchantAction) {
    if (action === 'upload_retouch') return setSheet('retouch')
    if (action === 'send_delivery') return setSheet('delivery')
    if (action === 'reschedule') return setSheet('reschedule')
    // copy_done 必须带 folder，手机端弹层手填
    if (action === 'copy_done') return setSheet('copy')

    const meta = ACTION[action]
    const payload = action === 'confirm_offline_payment' ? { stage: stageOf() } : undefined
    if (meta.confirm) {
      Alert.alert(meta.label, meta.confirm, [
        { text: '再想想', style: 'cancel' },
        { text: '确定', style: 'destructive', onPress: () => void mut.run(action, payload) },
      ])
    } else {
      void mut.run(action, payload)
    }
  }

  if (!actions.length) {
    return (
      <View style={styles.done}>
        <Button title="这个订单不需要再操作了" disabled block />
      </View>
    )
  }

  return (
    <View style={styles.wrap}>
      {actions.map((a) => (
        <Button
          key={a}
          title={ACTION[a].label}
          icon={ICON_OF[a]}
          variant={ACTION[a].tone === 'primary' ? 'primary' : ACTION[a].tone}
          size="lg"
          block
          loading={mut.busy}
          onPress={() => press(a)}
        />
      ))}

      <CopySheet
        open={sheet === 'copy'}
        onClose={() => setSheet(null)}
        onSubmit={async (folder) => {
          const ok = await mut.run('copy_done', { folder })
          if (ok) setSheet(null)
        }}
      />
      <RetouchSheet
        open={sheet === 'retouch'}
        onClose={() => setSheet(null)}
        onSubmit={async (urls) => {
          const ok = await mut.run('upload_retouch', { images: urls })
          if (ok) setSheet(null)
        }}
      />
      <DeliverySheet
        open={sheet === 'delivery'}
        onClose={() => setSheet(null)}
        initialUrl={order.downloadUrl}
        onSubmit={async (url) => {
          const ok = await mut.run('send_delivery', { downloadUrl: url })
          if (ok) setSheet(null)
        }}
      />
      <RescheduleSheet
        open={sheet === 'reschedule'}
        onClose={() => setSheet(null)}
        photographer={order.photographer}
        currentDate={order.scheduledDate}
        onSubmit={async (date, slotStart, slotEnd) => {
          const ok = await mut.run('reschedule', { date, slotStart, slotEnd })
          if (ok) setSheet(null)
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  done: { paddingVertical: 6 },
})
