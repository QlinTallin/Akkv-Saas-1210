import { useEffect, useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import type { Order } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { OrderActions } from '@/components/biz/OrderActions'
import { OrderCard, nameTails } from '@/components/biz/OrderCard'
import { Button } from '@/components/ui/Button'
import { Card, Inset } from '@/components/ui/Card'
import { Icon, type IconName } from '@/components/ui/Icon'
import { PageHeader, Hint, Kpi } from '@/components/ui/Section'
import { Empty, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { useQuery } from '@/hooks/useQuery'
import { placeLine } from '@/lib/location'
import { dateLabel, hhmm, todayStr, yuan } from '@/lib/format'
import { statusMeta } from '@/lib/order-status'
import { c, r, s } from '@/theme/tokens'
import { useAccent } from '@/theme/ThemeProvider'
import type { Accent } from '@/theme/accent'

/** 现场拍摄中 / 待拷卡 / 待交付，与原版工作台两段一致 */
const SHOOTING = new Set(['waiting_shoot', 'copying'])
const DELIVERING = new Set(['retouch_review', 'pending_balance'])

/** 工作台四个分区：原来横排四个 chip 占满一行还挤，改成 2×2 网格，每个占一半宽 */
type Section = 'shooting' | 'delivery' | 'today' | 'equipment'

const SECTIONS: Array<{ key: Section; label: string; icon: IconName; hint: string }> = [
  { key: 'shooting', label: '现场拍摄', icon: 'camera', hint: '计时与推进阶段' },
  { key: 'delivery', label: '交付管理', icon: 'upload', hint: '试修图 / 成片' },
  { key: 'today', label: '今天的安排', icon: 'schedule', hint: '今日全部订单' },
  { key: 'equipment', label: '设备清单', icon: 'hard-drive', hint: '当日携带器材' },
]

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
  const [section, setSection] = useState<Section>('shooting')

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
  const todayTails = useMemo(() => nameTails(orders), [orders])

  const counts: Record<Section, number> = {
    shooting: shooting.length,
    delivery: delivering.length,
    today: orders.length,
    equipment: orders.length,
  }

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

      {/* 2×2 分区网格：每个占一半宽，替代原来一行四个 chip */}
      <View style={styles.grid}>
        {SECTIONS.map((item) => {
          const active = section === item.key
          return (
            <Pressable
              key={item.key}
              onPress={() => setSection(item.key)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={[
                styles.tile,
                active && { borderColor: a.primary, backgroundColor: a.primarySoft },
              ]}
            >
              <View style={[styles.tileIcon, { backgroundColor: active ? c.card : a.primarySoft }]}>
                <Icon name={item.icon} size={18} color={a.primary} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.tileLabel, active && { color: a.primary }]} numberOfLines={1}>
                  {item.label}
                </Text>
                <Text style={styles.tileHint} numberOfLines={1}>
                  {item.hint}
                </Text>
              </View>
              {counts[item.key] ? (
                <View style={[styles.tileCount, { backgroundColor: active ? a.primary : c.cardDeep }]}>
                  <Text style={[styles.tileCountText, active && { color: c.white }]}>{counts[item.key]}</Text>
                </View>
              ) : null}
            </Pressable>
          )
        })}
      </View>

      {ordersQ.loading && !ordersQ.data ? <Loading /> : null}

      {section === 'shooting' ? (
        <>
          <Hint>实时正计时 · 拍完直接推进阶段</Hint>
          {!ordersQ.loading && shooting.length === 0 ? (
            <Inset>
              <Text style={styles.hint}>今天没有待拍摄的订单</Text>
            </Inset>
          ) : null}
          {shooting.map((o) => (
            <ShootingCard key={o.id} order={o} now={now} onOpen={() => router.push(`/(app)/orders/${o.id}`)} />
          ))}
        </>
      ) : null}

      {section === 'delivery' ? (
        <>
          <Hint>{delivering.length ? `${delivering.length} 单待交付` : '暂无待交付订单'}</Hint>
          {delivering.length === 0 ? (
            <Inset>
              <Text style={styles.hint}>摄影师出片后就会出现在这里</Text>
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
                      {o.contactName}
                      {todayTails.get(o.id) ?? ''} · {o.packageName}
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
        </>
      ) : null}

      {section === 'today' ? (
        orders.length === 0 ? (
          <Empty
            title="今天没有拍摄"
            description="客户在小程序下单后会同步到这里"
            actionTitle="补录订单"
            onAction={() => router.push('/(app)/orders/create')}
          />
        ) : (
          orders.map((o) => (
            <OrderCard
              key={o.id}
              order={o}
              nameTail={todayTails.get(o.id)}
              showContact
              onPress={() => router.push(`/(app)/orders/${o.id}`)}
            />
          ))
        )
      ) : null}

      {section === 'equipment' ? (
        <>
          <Hint>当天每场要带的器材在订单详情的「编辑清单 / 设备核对」里改，这里按订单进入。</Hint>
          {orders.length === 0 ? (
            <Inset>
              <Text style={styles.hint}>今天没有订单，也就没有要带的器材</Text>
            </Inset>
          ) : (
            orders.map((o) => (
              <Pressable key={o.id} onPress={() => router.push(`/(app)/orders/${o.id}`)}>
                <View style={styles.deliverRow}>
                  <View style={styles.deliverIcon}>
                    <Icon name="hard-drive" size={18} color={a.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.deliverTitle}>
                      {o.contactName}
                      {todayTails.get(o.id) ?? ''}
                    </Text>
                    <Text style={styles.deliverSub}>
                      {hhmm(o.slotStart)}-{hhmm(o.slotEnd)} · {placeLine(o)}
                    </Text>
                  </View>
                  <Icon name="chevron-right" size={18} color={c.muted} />
                </View>
              </Pressable>
            ))
          )}
          <Button title="我的设备库" icon="hard-drive" block onPress={() => router.push('/(app)/profile/equipment')} />
        </>
      ) : null}
    </Screen>
  )
}

function ShootingCard({ order, now, onOpen }: { order: Order; now: number; onOpen: () => void }) {
  const a = useAccent()
  const styles = useMemo(() => makeShootStyles(a), [a])
  const meta = statusMeta(order.status)
  // 优先用「到场打卡时间」正计时；没打卡就按当天预约时段起算。
  // 这里不做任何 admin 角色判断 —— 摄影师登录同样看到计时器。
  const planned = new Date(`${order.scheduledDate}T${hhmm(order.slotStart)}:00`).getTime()
  const punch = order.startedAt ? new Date(order.startedAt).getTime() : NaN
  const startAt = Number.isFinite(punch) ? punch : planned
  const running = Number.isFinite(startAt)
  const elapsed = running ? formatElapsed(now - startAt) : null

  return (
    <Card style={{ gap: s.md }}>
      <View style={styles.shootTop}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.shootTitle}>
            {order.contactName} · {order.packageName}
          </Text>
          <Text style={styles.shootSub}>
            {hhmm(order.slotStart)}-{hhmm(order.slotEnd)} · {placeLine(order)}
          </Text>
        </View>
        <Pressable onPress={onOpen} hitSlop={8}>
          <Icon name="chevron-right" size={18} color={c.muted} />
        </Pressable>
      </View>

      <Inset style={styles.timerInset}>
        <View style={{ flex: 1 }}>
          <Text style={styles.timerLabel}>
            {order.startedAt ? '已拍摄（按到场打卡计时）' : '已拍摄（按预约时段计时）'}
          </Text>
          <Text style={[styles.timerValue, { color: order.status === 'copying' ? a.primary : c.ink }]}>
            {elapsed ?? meta.label}
          </Text>
        </View>
        <View style={[styles.statusChip, { backgroundColor: a.primarySoft }]}>
          <Text style={[styles.statusChipText, { color: a.primary }]}>{meta.label}</Text>
        </View>
      </Inset>

      <Button title="设备整理清单" icon="hard-drive" block onPress={onOpen} />

      <OrderActions order={order} onDone={onOpen} />
    </Card>
  )
}

const styles = StyleSheet.create({
  hello: { fontSize: 20, fontWeight: '700', color: c.ink },
  helloSub: { fontSize: 12, color: c.muted },
  kpiRow: { flexDirection: 'row', gap: s.sm, alignItems: 'stretch' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: s.sm },
  tile: {
    width: '48.5%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: s.sm,
    paddingVertical: s.sm,
    paddingHorizontal: s.sm,
    borderRadius: r.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.card,
  },
  tileIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  tileLabel: { fontSize: 13, fontWeight: '700', color: c.ink },
  tileHint: { fontSize: 10, color: c.muted, marginTop: 1 },
  tileCount: { minWidth: 20, paddingHorizontal: 5, paddingVertical: 1, borderRadius: r.pill, alignItems: 'center' },
  tileCountText: { fontSize: 10, fontWeight: '700', color: c.ink2 },
  hint: { fontSize: 12, color: c.muted },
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

const makeShootStyles = (a: Accent) =>
  StyleSheet.create({
    shootTop: { flexDirection: 'row', alignItems: 'center', gap: s.sm },
    shootTitle: { fontSize: 15, fontWeight: '700', color: c.ink },
    shootSub: { fontSize: 12, color: c.muted },
    timerInset: { flexDirection: 'row', alignItems: 'center' },
    timerLabel: { fontSize: 11, color: c.muted },
    timerValue: { fontSize: 22, fontWeight: '700', letterSpacing: 1 },
    statusChip: { paddingHorizontal: s.sm, paddingVertical: 4, borderRadius: r.pill },
    statusChipText: { fontSize: 11, fontWeight: '700' },
  })
