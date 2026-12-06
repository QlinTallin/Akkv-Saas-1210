import { useMemo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import type { Order } from '@/api/types'
import { statusMeta } from '@/lib/order-status'
import { hhmm, yuan } from '@/lib/format'
import { placeLine } from '@/lib/location'
import { overdueDays } from '@/lib/deadline'
import { useAccent } from '@/theme/ThemeProvider'
import type { Accent } from '@/theme/accent'
import { c, s } from '@/theme/tokens'

/**
 * 订单卡两行结构（2026-12-06 用户拍板）：
 *
 *   周亦然                      ¥238
 *   单人正片 · 12-04 10:00
 *
 * 第一行：客户名（左，加粗）+ 金额（右）；第二行：套系名 · 日期 时间（次要色，单行省略）。
 * 重名客户在名字后补手机尾号（`周亦然 · 3797`），只在同名超过 1 个时补，
 * 由父级用 `withNameTail` 计算后经 `nameTail` 传进来，避免每张卡都去扫全量订单。
 */
export function OrderCard({
  order,
  nameTail,
  marker,
  onPress,
  showContact,
}: {
  order: Order
  /** 同名客户时由列表统一算好的「· 3797」后缀，没有就传 undefined */
  nameTail?: string
  /**
   * 「今天」视图的作业标记，显示在卡片右上角：
   * shoot = 今天要拍，deliver = 今天要交付。null/undefined 不显示。
   */
  marker?: 'shoot' | 'deliver' | null
  onPress?: () => void
  showContact?: boolean
}) {
  const a = useAccent()
  const styles = useMemo(() => makeStyles(a), [a])
  // 唯一安全读法：未知状态回退成灰色角标，不会 undefined.tone
  const meta = statusMeta(order.status)
  const customer = `${order.contactName || '未留名'}${nameTail ?? ''}`
  return (
    <Pressable onPress={onPress}>
      <Card style={styles.card}>
        <View style={styles.top}>
          <Text style={styles.no}>{order.orderNo}</Text>
          <View style={styles.badges}>
            {marker ? (
              <Badge tone={marker === 'shoot' ? 'warning' : 'primary'} label={marker === 'shoot' ? '要拍' : '要交付'} />
            ) : null}
            <Badge tone={meta.tone} label={meta.label} />
            {(() => {
              const late = overdueDays(order)
              return late > 0 ? <Badge tone="danger" label={`超期 ${late} 天`} /> : null
            })()}
          </View>
        </View>

        <View style={styles.titleRow}>
          <Text style={styles.customer} numberOfLines={1}>
            {customer}
          </Text>
          <Text style={styles.amount}>{yuan(order.totalAmount)}</Text>
        </View>

        <Text style={styles.subLine} numberOfLines={1}>
          {order.packageName} · {order.scheduledDate.slice(5)} {hhmm(order.slotStart)}
        </Text>

        <Text style={styles.lineDim} numberOfLines={1}>
          {placeLine(order)}
        </Text>

        {showContact && order.contactPhone ? (
          <Text style={styles.phoneLine} numberOfLines={1}>
            联系电话 {order.contactPhone}
          </Text>
        ) : null}

        {order.paidAmount < order.totalAmount ? (
          <Text style={styles.unpaid}>待收 {yuan(order.totalAmount - order.paidAmount)}</Text>
        ) : null}
      </Card>
    </Pressable>
  )
}

/** 列表里同名客户的判定：按 contactName 分组，只有出现 >1 单才补手机尾号 */
export function nameTails(orders: Array<Pick<Order, 'id' | 'contactName' | 'contactPhone'>>): Map<string, string> {
  const count = new Map<string, number>()
  for (const o of orders) count.set(o.contactName, (count.get(o.contactName) ?? 0) + 1)
  const tails = new Map<string, string>()
  for (const o of orders) {
    if ((count.get(o.contactName) ?? 0) <= 1) continue
    const tail = (o.contactPhone ?? '').replace(/\D/g, '').slice(-4)
    if (tail) tails.set(o.id, ` · ${tail}`)
  }
  return tails
}

const makeStyles = (a: Accent) =>
  StyleSheet.create({
    card: { gap: 6 },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: s.sm },
    badges: { flexDirection: 'row', alignItems: 'center', gap: s.xs },
    no: { fontSize: 11, color: c.muted, letterSpacing: 0.4 },
    titleRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: s.sm },
    customer: { fontSize: 16, fontWeight: '700', color: c.ink, flexShrink: 1 },
    amount: { fontSize: 15, fontWeight: '700', color: a.primary },
    subLine: { fontSize: 13, color: c.ink2 },
    lineDim: { fontSize: 12, color: c.muted },
    phoneLine: { fontSize: 12, color: c.secondary },
    unpaid: { fontSize: 12, color: c.warning, fontWeight: '600' },
  })
