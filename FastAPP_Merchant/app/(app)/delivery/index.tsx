import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import type { Order } from '@/api/types'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { Hint, PageHeader } from '@/components/ui/Section'
import { Empty, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { useQuery } from '@/hooks/useQuery'
import { dateLabel, hhmm, yuan } from '@/lib/format'
import { statusMeta } from '@/lib/order-status'
import { c, r, s } from '@/theme/tokens'

/** 交付阶段 = 试修中 / 待收尾款 / 已交付，原版 delivery 就是这一段的作业台 */
const DELIVERY_STATUS = new Set(['retouch_review', 'pending_balance', 'delivered'])

export default function DeliveryScreen() {
  const router = useRouter()
  const q = useQuery('orders:all', (): Promise<Order[]> => api.adminOrders({ limit: 200 }), { ttl: 15_000 })
  const rows = (q.data ?? []).filter((o) => DELIVERY_STATUS.has(o.status))

  return (
    <Screen onRefresh={q.reload} refreshing={q.loading}>
      <PageHeader
        icon="upload"
        title="订单交付"
        subtitle="试修图 · 成片链接 · 完单"
        right={<Button title="补录" icon="plus" onPress={() => router.push('/(app)/orders/create')} />}
      />
      {q.loading && !q.data ? <Loading /> : null}
      {!q.loading && rows.length === 0 ? (
        <Empty title="暂无待交付订单" description="拍摄完成后的订单会进入这里" />
      ) : (
        rows.map((o) => (
          <Pressable key={o.id} onPress={() => router.push(`/(app)/delivery/${o.id}`)}>
            <View style={styles.row}>
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: s.sm }}>
                  <Text style={styles.name}>{o.contactName}</Text>
                  <Badge tone={o.status === 'delivered' ? 'success' : 'primary'} label={statusMeta(o.status).label} />
                </View>
                <Text style={styles.sub}>
                  {o.orderNo} · {dateLabel(o.scheduledDate)} {hhmm(o.slotStart)} · {o.packageName}
                </Text>
                <Text style={styles.sub}>
                  已收 {yuan(o.paidAmount)} / 应付 {yuan(o.totalAmount)}
                  {o.downloadUrl ? ' · 已填交付链接' : ''}
                </Text>
              </View>
              <Icon name="chevron-right" size={18} color={c.muted} />
            </View>
          </Pressable>
        ))
      )}
      <Hint>一个订单的完整操作（设备核对、消息、日志）在订单详情页。</Hint>
    </Screen>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s.md,
    padding: s.md,
    backgroundColor: c.card,
    borderRadius: r.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  name: { fontSize: 15, fontWeight: '700', color: c.ink },
  sub: { fontSize: 12, color: c.muted },
})
