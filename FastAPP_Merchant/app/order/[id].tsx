import { useLocalSearchParams } from 'expo-router'
import { Image } from 'expo-image'
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { OrderActions } from '@/components/biz/OrderActions'
import { StageBar } from '@/components/biz/StageBar'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Screen } from '@/components/ui/Screen'
import { ErrorView, Loading } from '@/components/ui/States'
import { api } from '@/api'
import { useQuery } from '@/hooks/useQuery'
import { dateLabel, hhmm, yuan } from '@/lib/format'
import { statusMeta } from '@/lib/order-status'
import { c, r, s } from '@/theme/tokens'
import { useAccent } from '@/theme/ThemeProvider'

const SERVICE: Record<string, string> = { zhengpian: '正片', changzhao: '场照' }
const PLACE: Record<string, string> = { outdoor: '外拍', studio: '影棚', comic: '漫展现场' }

export default function OrderDetail() {
  const params = useLocalSearchParams<{ id: string }>()
  const a = useAccent()
  const id = String(params.id ?? '')
  const q = useQuery(`order:${id}`, () => api.order(id), { enabled: !!id })
  const order = q.data

  if (q.loading && !order) return <Loading />
  if (!order) return <ErrorView message={q.error ?? '订单不存在'} onRetry={q.reload} />

  const meta = statusMeta(order.status)

  return (
    <Screen refreshing={q.loading} onRefresh={q.reload}>
      <Card style={styles.statusBox}>
        <View style={styles.statusTop}>
          <Text style={styles.no}>{order.orderNo}</Text>
          <Badge tone={meta.tone} label={meta.label} />
        </View>
        <StageBar status={order.status} />
      </Card>

      <Card style={styles.block}>
        <Text style={styles.h2}>拍摄信息</Text>
        <Row label="套餐" value={`${order.packageName} × ${order.guestCount} 人`} />
        <Row
          label="时间"
          value={`${dateLabel(order.scheduledDate)} ${hhmm(order.slotStart)}-${hhmm(order.slotEnd)}`}
        />
        <Row label="摄影师" value={order.photographer === 'qinglin' ? '青麟' : '夏七'} />
        <Row label="类型" value={SERVICE[order.serviceType] ?? ''} />
        <Row label="地点" value={`${PLACE[order.locationType] ?? ''} · ${order.locationDetail}`} />
        {order.note ? <Row label="备注" value={order.note} /> : null}
      </Card>

      <Card style={styles.block}>
        <Text style={styles.h2}>客户</Text>
        <Row label="称呼" value={order.contactName} />
        <Pressable onPress={() => void Linking.openURL(`tel:${order.contactPhone}`)}>
          <Row label="电话" value={order.contactPhone} highlight accent={a.primary} />
        </Pressable>
        {order.contactWechat ? <Row label="微信" value={order.contactWechat} /> : null}
      </Card>

      <Card style={styles.block}>
        <Text style={styles.h2}>费用</Text>
        <Row label="套餐价" value={yuan(order.packagePrice)} />
        {order.discountAmount > 0 ? <Row label="优惠" value={`-${yuan(order.discountAmount)}`} /> : null}
        <Row label="应收" value={yuan(order.totalAmount)} />
        <Row label="定金" value={yuan(order.depositAmount)} />
        <Row label="尾款" value={yuan(order.balanceAmount)} />
        <Row label="已收" value={yuan(order.paidAmount)} highlight accent={a.primary} />
      </Card>

      {order.retouchImages?.length ? (
        <Card style={styles.block}>
          <Text style={styles.h2}>试修图（{order.retouchImages.length} 张）</Text>
          <View style={styles.thumbs}>
            {order.retouchImages.map((u) => (
              <Image key={u} source={{ uri: u }} style={styles.thumb} contentFit="cover" />
            ))}
          </View>
        </Card>
      ) : null}

      {order.downloadUrl ? (
        <Card style={styles.block}>
          <Text style={styles.h2}>成片链接</Text>
          <Text selectable style={styles.link}>
            {order.downloadUrl}
          </Text>
        </Card>
      ) : null}

      <Text style={styles.h2}>可以做的操作</Text>
      <OrderActions order={order} onDone={q.reload} />
    </Screen>
  )
}

function Row({
  label,
  value,
  highlight,
  accent,
}: {
  label: string
  value: string
  highlight?: boolean
  accent?: string
}) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text
        style={[styles.rowValue, highlight && { color: accent, fontWeight: '700' }]}
        numberOfLines={2}
      >
        {value}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  statusBox: { gap: s.sm },
  statusTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  no: { fontSize: 11, color: c.muted, letterSpacing: 0.4 },
  block: { gap: 8 },
  h2: { fontSize: 14, fontWeight: '700', color: c.ink, marginTop: s.xs },
  row: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: s.md },
  rowLabel: { fontSize: 13, color: c.muted },
  rowValue: { fontSize: 13, color: c.ink, flexShrink: 1, textAlign: 'right' },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: s.sm, paddingTop: s.xs },
  thumb: { width: 72, height: 72, borderRadius: r.sm, backgroundColor: c.cardDeep },
  link: { fontSize: 12, color: c.secondary, lineHeight: 18 },
})
