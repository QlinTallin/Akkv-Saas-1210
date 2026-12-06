import { StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { PageHeader } from '@/components/ui/Section'
import { Empty, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { useQuery } from '@/hooks/useQuery'
import { statusMeta } from '@/lib/order-status'
import { c, s } from '@/theme/tokens'

export default function CreateDeliveryScreen() {
  const router = useRouter()
  const q = useQuery('orders:all', () => api.adminOrders({ limit: 200 }))
  const rows = (q.data ?? []).filter((o) => !['delivered', 'cancelled', 'pending_deposit'].includes(o.status))

  return (
    <Screen onRefresh={q.reload} refreshing={q.loading}>
      <PageHeader icon="upload" title="选择要交付的订单" subtitle="从拍摄完成之后的订单里选" />
      {q.loading && !q.data ? <Loading /> : null}
      {!q.loading && rows.length === 0 ? <Empty title="没有可交付的订单" /> : null}
      {rows.map((o) => (
        <Card key={o.id} style={{ gap: s.sm }}>
          <View style={{ gap: 2 }}>
            <Text style={styles.name}>
              {o.contactName} · {o.packageName}
            </Text>
            <Text style={styles.sub}>
              {o.orderNo} · {statusMeta(o.status).label}
            </Text>
          </View>
          <Button title="去交付" variant="primary" onPress={() => router.push(`/(app)/delivery/${o.id}`)} />
        </Card>
      ))}
    </Screen>
  )
}

const styles = StyleSheet.create({
  name: { fontSize: 15, fontWeight: '700', color: c.ink },
  sub: { fontSize: 12, color: c.muted },
})
