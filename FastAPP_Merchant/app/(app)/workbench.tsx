import { useMemo } from 'react'
import { useRouter } from 'expo-router'
import { StyleSheet, Text, View } from 'react-native'
import { OrderCard } from '@/components/biz/OrderCard'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Empty, ErrorView, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { api } from '@/api'
import { useAuth } from '@/auth/AuthProvider'
import { useQuery } from '@/hooks/useQuery'
import { dateLabel, todayStr, yuan } from '@/lib/format'
import { priorityOf } from '@/lib/order-status'
import type { Order } from '@/api/types'
import { useAccent } from '@/theme/ThemeProvider'
import type { Accent } from '@/theme/accent'
import { c, s } from '@/theme/tokens'

export default function Workbench() {
  const router = useRouter()
  const { user } = useAuth()
  const today = todayStr()
  const q = useQuery(`orders:today:${today}`, () => api.adminOrders({ date: today }))
  const a = useAccent()
  const styles = useMemo(() => makeStyles(a), [a])

  const orders = q.data ?? []
  const todo = orders.filter((o) => o.status !== 'delivered' && o.status !== 'cancelled')
  const income = orders
    .filter((o) => o.paidAmount > 0)
    .reduce((sum, o) => sum + o.paidAmount, 0)
  const sorted = [...orders].sort((x, y) => priorityOf(x.status) - priorityOf(y.status))

  return (
    <Screen refreshing={q.loading} onRefresh={q.reload}>
      <View style={styles.hello}>
        <Text style={styles.helloTitle}>{user?.nickname ?? '你好'}</Text>
        <Text style={styles.helloSub}>{dateLabel(today)} · 今天有 {orders.length} 场</Text>
      </View>

      <View style={styles.stats}>
        <Stat label="今日场次" value={String(orders.length)} a={a} styles={styles} />
        <Stat label="待处理" value={String(todo.length)} a={a} styles={styles} />
        <Stat label="今日已收" value={yuan(income)} a={a} styles={styles} />
      </View>

      <View style={styles.quick}>
        <Button title="券码核销" icon="camera" onPress={() => router.push('/coupons')} style={{ flex: 1 }} />
        <Button title="全部订单" icon="orders" onPress={() => router.push('/(app)/orders')} style={{ flex: 1 }} />
        <Button title="排期" icon="schedule" onPress={() => router.push('/(app)/schedule')} style={{ flex: 1 }} />
      </View>
      <View style={styles.quick}>
        <Button
          title="今日出行 · 设备确认"
          icon="arrow"
          variant="primary"
          onPress={() => router.push('/(app)/trip')}
          style={{ flex: 1 }}
        />
      </View>

      <Text style={styles.section}>今天的安排</Text>

      {q.loading && !q.data ? <Loading /> : null}
      {q.error ? <ErrorView message={q.error} onRetry={q.reload} /> : null}
      {!q.loading && !q.error && !orders.length ? (
        <Empty title="今天没有拍摄" description="档期空着的时候，可以去排期页把时段放出来。" />
      ) : null}

      {sorted.map((o: Order) => (
        <OrderCard key={o.id} order={o} showContact onPress={() => router.push(`/order/${o.id}`)} />
      ))}
    </Screen>
  )
}

function Stat({
  label,
  value,
  a,
  styles,
}: {
  label: string
  value: string
  a: Accent
  styles: ReturnType<typeof makeStyles>
}) {
  return (
    <Card style={styles.stat}>
      <Text style={[styles.statValue, { color: a.primary }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </Card>
  )
}

const makeStyles = (_a: Accent) =>
  StyleSheet.create({
    hello: { paddingTop: s.sm, gap: 4 },
    helloTitle: { fontSize: 22, fontWeight: '800', color: c.ink },
    helloSub: { fontSize: 13, color: c.muted },
    stats: { flexDirection: 'row', gap: s.sm },
    stat: { flex: 1, paddingVertical: s.md, paddingHorizontal: s.sm, alignItems: 'center', gap: 2 },
    statValue: { fontSize: 18, fontWeight: '800' },
    statLabel: { fontSize: 11, color: c.muted },
    quick: { flexDirection: 'row', gap: s.sm },
    section: { fontSize: 15, fontWeight: '700', color: c.ink, marginTop: s.xs },
  })
