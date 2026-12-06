import { useEffect, useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import type { Order } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { OrderActions } from '@/components/biz/OrderActions'
import { OrderCard } from '@/components/biz/OrderCard'
import { Button } from '@/components/ui/Button'
import { Card, Inset } from '@/components/ui/Card'
import { Icon, type IconName } from '@/components/ui/Icon'
import { PageHeader, SectionTitle, Hint, Kpi } from '@/components/ui/Section'
import { Empty, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { useQuery } from '@/hooks/useQuery'
import { dateLabel, hhmm, todayStr, yuan } from '@/lib/format'
import { statusMeta } from '@/lib/order-status'
import { c, r, s } from '@/theme/tokens'
import { useAccent } from '@/theme/ThemeProvider'

/** 现场拍摄中 / 待拷卡 / 待交付，与原版工作台两段一致 */
const SHOOTING = new Set(['waiting_shoot', 'copying'])
const DELIVERING = new Set(['retouch_review', 'pending_balance'])

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const sec = total % 60
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(h)}:${p(m)}:${p(sec)}`
}

export default function WorkbenchScreen() {
  const { user } = useAuth()
  const a = useAccent()
  const router = useRouter()
  const [now, setNow] = useState(Date.now())

  const today = todayStr()
  const ordersQ = useQuery('orders:today', () => api.adminOrders({ filter: 'today' }), { ttl: 10_000 })

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  const orders = ordersQ.data ?? []
  const shooting = useMemo(() => orders.filter((o) => SHOOTING.has(o.status)), [orders])
  const delivering = useMemo(() => orders.filter((o) => DELIVERING.has(o.status)), [orders])
  const paidToday = orders.reduce((sum, o) => sum + o.paidAmount, 0)

  return (
    <Screen onRefresh={ordersQ.reload} refreshing={ordersQ.loading}>
      <PageHeader
        icon="workbench"
        title="工作台"
        subtitle={`${dateLabel(today)} · 今天 ${orders.length} 场`}
        right={
          <Button title="补录订单" icon="plus" variant="primary" onPress={() => router.push('/(app)/orders/create')} />
        }
      />

      <Card style={{ gap: s.md }}>
        <View style={{ gap: 4 }}>
          <Text style={styles.hello}>你好，{user?.nickname ?? '摄影师'}</Text>
          <Text style={styles.helloSub}>
            {user?.photographer ? `${user.photographer === 'qinglin' ? '青麟' : '夏七'} · ` : ''}
            今天有 {orders.length} 场拍摄
          </Text>
        </View>
        <View style={styles.kpiRow}>
          <Kpi label="今日场次" value={`${orders.length}`} />
          <Kpi label="待处理" value={`${shooting.length + delivering.length}`} tone={c.warning} />
          <Kpi label="今日已收" value={yuan(paidToday)} tone={c.success} />
        </View>
      </Card>

      <View style={styles.quickRow}>
        <Quick icon="camera" label="券码核销" onPress={() => router.push('/(app)/coupons')} />
        <Quick icon="star" label="客片精选" onPress={() => router.push('/(app)/samples')} />
        <Quick icon="hard-drive" label="我的设备" onPress={() => router.push('/(app)/profile/equipment')} />
        <Quick icon="megaphone" label="营销管理" onPress={() => router.push('/(app)/(tabs)/marketing')} />
      </View>

      <SectionTitle title="现场拍摄" action={<Text style={styles.sectionHint}>实时正计时 · 拍完直接推进阶段</Text>} />

      {ordersQ.loading && !ordersQ.data ? <Loading /> : null}

      {!ordersQ.loading && shooting.length === 0 ? (
        <Inset>
          <Text style={styles.hint}>今天没有待拍摄的订单</Text>
        </Inset>
      ) : null}

      {shooting.map((o) => (
        <ShootingCard key={o.id} order={o} now={now} onOpen={() => router.push(`/(app)/orders/${o.id}`)} />
      ))}

      <SectionTitle
        title="交付管理"
        action={
          delivering.length ? <Text style={styles.sectionHint}>{delivering.length} 单待交付</Text> : undefined
        }
      />

      {delivering.length === 0 ? (
        <Inset>
          <Text style={styles.hint}>暂无待交付订单</Text>
        </Inset>
      ) : (
        delivering.map((o) => (
          <Pressable key={o.id} onPress={() => router.push(`/(app)/orders/${o.id}`)}>
            <View style={styles.deliverRow}>
              <View style={styles.deliverIcon}>
                <Icon name="upload" size={18} color={a.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.deliverTitle}>
                  {o.contactName} · {o.packageName}
                </Text>
                <Text style={styles.deliverSub}>
                  {o.orderNo} · {dateLabel(o.scheduledDate)} {hhmm(o.slotStart)} ·{' '}
                  {statusMeta(o.status).label}
                </Text>
              </View>
              <Icon name="chevron-right" size={18} color={c.muted} />
            </View>
          </Pressable>
        ))
      )}

      <SectionTitle title="今天的安排" />
      {orders.length === 0 ? (
        <Empty
          title="今天没有拍摄"
          description="客户在小程序下单后会同步到这里"
          actionTitle="补录订单"
          onAction={() => router.push('/(app)/orders/create')}
        />
      ) : (
        orders.map((o) => (
          <OrderCard key={o.id} order={o} showContact onPress={() => router.push(`/(app)/orders/${o.id}`)} />
        ))
      )}
    </Screen>
  )
}

function ShootingCard({ order, now, onOpen }: { order: Order; now: number; onOpen: () => void }) {
  const a = useAccent()
  const meta = statusMeta(order.status)
  const startAt = new Date(`${order.scheduledDate}T${hhmm(order.slotStart)}:00`).getTime()
  const running = order.status === 'waiting_shoot' && Number.isFinite(startAt)
  const elapsed = running ? formatElapsed(now - startAt) : null

  return (
    <Card style={{ gap: s.md }}>
      <View style={styles.shootTop}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.shootTitle}>
            {order.contactName} · {order.packageName}
          </Text>
          <Text style={styles.shootSub}>
            {hhmm(order.slotStart)}-{hhmm(order.slotEnd)} · {order.locationDetail}
          </Text>
        </View>
        <Pressable onPress={onOpen} hitSlop={8}>
          <Icon name="chevron-right" size={18} color={c.muted} />
        </Pressable>
      </View>

      <Inset style={styles.timerInset}>
        <View style={{ flex: 1 }}>
          <Text style={styles.timerLabel}>{running ? '已拍摄' : '拍摄结束，待拷卡'}</Text>
          <Text style={[styles.timerValue, { color: order.status === 'copying' ? a.primary : c.ink }]}>
            {elapsed ?? meta.label}
          </Text>
        </View>
        <View style={[styles.statusChip, { backgroundColor: a.primarySoft }]}>
          <Text style={[styles.statusChipText, { color: a.primary }]}>{meta.label}</Text>
        </View>
      </Inset>

      <View style={{ flexDirection: 'row', gap: s.sm }}>
        <View style={{ flex: 1 }}>
          <Button title="设备整理清单" icon="hard-drive" onPress={onOpen} />
        </View>
      </View>

      <OrderActions order={order} onDone={onOpen} />
    </Card>
  )
}

function Quick({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const a = useAccent()
  return (
    <Pressable onPress={onPress} style={styles.quick}>
      <View style={[styles.quickIcon, { backgroundColor: a.primarySoft }]}>
        <Icon name={icon} size={20} color={a.primary} />
      </View>
      <Text style={styles.quickLabel}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  hello: { fontSize: 20, fontWeight: '700', color: c.ink },
  helloSub: { fontSize: 12, color: c.muted },
  kpiRow: { flexDirection: 'row', gap: s.sm },
  quickRow: { flexDirection: 'row', gap: s.sm },
  quick: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
    paddingVertical: s.md,
    borderRadius: r.lg,
    backgroundColor: c.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  quickIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  quickLabel: { fontSize: 11, color: c.ink2, fontWeight: '600' },
  sectionHint: { fontSize: 11, color: c.muted },
  hint: { fontSize: 12, color: c.muted },
  shootTop: { flexDirection: 'row', alignItems: 'center', gap: s.sm },
  shootTitle: { fontSize: 15, fontWeight: '700', color: c.ink },
  shootSub: { fontSize: 12, color: c.muted },
  timerInset: { flexDirection: 'row', alignItems: 'center' },
  timerLabel: { fontSize: 11, color: c.muted },
  timerValue: { fontSize: 22, fontWeight: '700', letterSpacing: 1 },
  statusChip: { paddingHorizontal: s.sm, paddingVertical: 4, borderRadius: r.pill },
  statusChipText: { fontSize: 11, fontWeight: '700' },
  deliverRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s.md,
    padding: s.md,
    backgroundColor: c.card,
    borderRadius: r.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  deliverIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: c.cardDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deliverTitle: { fontSize: 14, fontWeight: '600', color: c.ink },
  deliverSub: { fontSize: 11, color: c.muted, marginTop: 2 },
})
