import { useMemo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import type { Order } from '@/api/types'
import { statusMeta } from '@/lib/order-status'
import { dateLabel, hhmm, yuan } from '@/lib/format'
import { useAccent } from '@/theme/ThemeProvider'
import type { Accent } from '@/theme/accent'
import { c, s } from '@/theme/tokens'

const SERVICE: Record<string, string> = { zhengpian: '正片', changzhao: '场照' }
const PLACE: Record<string, string> = { outdoor: '外拍', studio: '影棚', comic: '漫展现场' }

export function OrderCard({
  order,
  onPress,
  showContact,
}: {
  order: Order
  onPress?: () => void
  showContact?: boolean
}) {
  const a = useAccent()
  const styles = useMemo(() => makeStyles(a), [a])
  // 唯一安全读法：未知状态回退成灰色角标，不会 undefined.tone
  const meta = statusMeta(order.status)
  return (
    <Pressable onPress={onPress}>
      <Card style={styles.card}>
        <View style={styles.top}>
          <Text style={styles.no}>{order.orderNo}</Text>
          <Badge tone={meta.tone} label={meta.label} />
        </View>

        <View style={styles.titleRow}>
          <Text style={styles.title}>{order.packageName}</Text>
          <Text style={styles.amount}>{yuan(order.totalAmount)}</Text>
        </View>

        <Text style={styles.line}>
          {dateLabel(order.scheduledDate)} {hhmm(order.slotStart)}-{hhmm(order.slotEnd)} ·{' '}
          {order.photographer === 'qinglin' ? '青麟' : '夏七'} · {SERVICE[order.serviceType] ?? ''}
        </Text>
        <Text style={styles.lineDim} numberOfLines={1}>
          {PLACE[order.locationType] ?? ''} · {order.locationDetail}
        </Text>

        {showContact ? (
          <View style={styles.contact}>
            <Text style={styles.contactName}>{order.contactName}</Text>
            <Text style={styles.contactPhone}>{order.contactPhone}</Text>
          </View>
        ) : null}

        {order.paidAmount < order.totalAmount ? (
          <Text style={styles.unpaid}>
            待收 {yuan(order.totalAmount - order.paidAmount)}
          </Text>
        ) : null}
      </Card>
    </Pressable>
  )
}

const makeStyles = (a: Accent) =>
  StyleSheet.create({
    card: { gap: 6 },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    no: { fontSize: 11, color: c.muted, letterSpacing: 0.4 },
    titleRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: s.sm },
    title: { fontSize: 16, fontWeight: '700', color: c.ink, flexShrink: 1 },
    amount: { fontSize: 15, fontWeight: '700', color: a.primary },
    line: { fontSize: 13, color: c.ink2 },
    lineDim: { fontSize: 12, color: c.muted },
    contact: { flexDirection: 'row', gap: s.sm, marginTop: 2 },
    contactName: { fontSize: 12, color: c.ink2, fontWeight: '600' },
    contactPhone: { fontSize: 12, color: c.secondary },
    unpaid: { fontSize: 12, color: c.warning, fontWeight: '600' },
  })
