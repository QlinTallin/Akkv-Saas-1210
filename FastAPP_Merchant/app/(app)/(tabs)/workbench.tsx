import { useMemo, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import { useAuth } from '@/auth/AuthProvider'
import { OrderCard, nameTails } from '@/components/biz/OrderCard'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Icon, type IconName } from '@/components/ui/Icon'
import { Kpi, PageHeader, SectionTitle } from '@/components/ui/Section'
import { Segmented } from '@/components/ui/Segmented'
import { Empty, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { useQuery } from '@/hooks/useQuery'
import { dateLabel, todayStr, yuan } from '@/lib/format'
import { FLOW, STATUS, type OrderStatus } from '@/lib/order-status'
import { c, r, s } from '@/theme/tokens'
import { useAccent } from '@/theme/ThemeProvider'

/** 现场拍摄中 / 待拷卡：只用于「待处理」KPI，不再单独成区（计时已挪到订单详情） */
const SHOOTING = new Set(['waiting_shoot', 'copying'])
const DELIVERING = new Set(['retouch_review', 'pending_balance'])

/**
 * 工作台三格导航（2026-12-06 调整）：
 * 「现场拍摄」整块删除——它没有独立意义，到场打卡与计时都在订单详情里；
 * 三格点击都是直接跳转 / 滚动到目标，不再"展开在下方、还要从顶部往下滑"。
 *
 * 2026-12-06 再调整：全部订单从「档期管理」搬到这里，工作台底部是订单区，
 * 顶部一排状态筛选（默认全部），档期页只保留当天订单摘要。
 */
type Section = 'delivery' | 'orders' | 'equipment'

const SECTIONS: Array<{ key: Section; label: string; icon: IconName; hint: string }> = [
  { key: 'delivery', label: '交付管理', icon: 'upload', hint: '试修 / 成片' },
  { key: 'orders', label: '订单', icon: 'schedule', hint: '全部与筛选' },
  { key: 'equipment', label: '设备清单', icon: 'hard-drive', hint: '当日器材' },
]

/** 订单区筛选：全部 + 交付流程八态 + 已取消（全部来自 order-status 单一真源） */
type StatusFilter = OrderStatus | 'all'
const STATUS_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: '全部' },
  ...FLOW.map((st) => ({ value: st, label: STATUS[st].label })),
  { value: 'cancelled', label: STATUS.cancelled.label },
]

export default function WorkbenchScreen() {
  const { user } = useAuth()
  const a = useAccent()
  const router = useRouter()
  const scrollRef = useRef<ScrollView>(null)
  const ordersY = useRef(0)

  const today = todayStr()
  const [status, setStatus] = useState<StatusFilter>('all')

  const todayQ = useQuery('orders:today', () => api.adminOrders({ filter: 'today' }), { ttl: 10_000 })
  // 默认不带 status = 后端返回全部订单（最多 300 条，按拍摄日期倒序）
  const ordersQ = useQuery(
    `orders:list:${status}`,
    () => api.adminOrders(status === 'all' ? {} : { status }),
    { ttl: 10_000 },
  )

  const todayOrders = todayQ.data ?? []
  const orders = ordersQ.data ?? []
  const shooting = useMemo(() => todayOrders.filter((o) => SHOOTING.has(o.status)), [todayOrders])
  const delivering = useMemo(() => todayOrders.filter((o) => DELIVERING.has(o.status)), [todayOrders])
  const paidToday = todayOrders.reduce((sum, o) => sum + o.paidAmount, 0)
  const tails = useMemo(() => nameTails(orders), [orders])

  // 设备清单不显示数字：那里的数字容易被读成「几台设备」，而它实际只是今天要备货的订单数
  const counts: Partial<Record<Section, number>> = {
    delivery: delivering.length,
    orders: orders.length,
  }

  /** 设备清单 → 设备库页；交付管理 → 交付列表；全部订单 → 滚到下方订单区 */
  function open(key: Section) {
    if (key === 'equipment') return router.push('/(app)/profile/equipment')
    if (key === 'delivery') return router.push('/(app)/delivery')
    scrollRef.current?.scrollTo({ y: Math.max(0, ordersY.current - s.sm), animated: true })
  }

  return (
    <Screen
      scrollRef={scrollRef}
      onRefresh={() => {
        todayQ.reload()
        ordersQ.reload()
      }}
      refreshing={todayQ.loading || ordersQ.loading}
    >
      <PageHeader
        icon="workbench"
        title="工作台"
        subtitle={`${dateLabel(today)} · 今天 ${todayOrders.length} 场`}
        right={
          <Button title="补录订单" icon="plus" variant="primary" onPress={() => router.push('/(app)/orders/create')} />
        }
      />

      <Card style={{ gap: s.md }}>
        <View style={{ gap: 4 }}>
          <Text style={styles.hello}>你好，{user?.nickname ?? '摄影师'}</Text>
          <Text style={styles.helloSub}>
            {user?.photographer ? `${user.photographer === 'qinglin' ? '青麟' : '夏七'} · ` : ''}
            今天有 {todayOrders.length} 场拍摄
          </Text>
        </View>
        <View style={styles.kpiRow}>
          <Kpi label="今日场次" value={`${todayOrders.length}`} />
          <Kpi label="待处理" value={`${shooting.length + delivering.length}`} tone={c.warning} />
          <Kpi label="今日已收" value={yuan(paidToday)} tone={c.success} />
        </View>
      </Card>

      {/* 三格导航：每个都直接到目的地，不在下方展开 */}
      <View style={styles.grid}>
        {SECTIONS.map((item) => (
          <Pressable
            key={item.key}
            onPress={() => open(item.key)}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            style={({ pressed }) => [styles.tile, pressed && { opacity: 0.7 }]}
          >
            <View style={[styles.tileIcon, { backgroundColor: a.primarySoft }]}>
              <Icon name={item.icon} size={18} color={a.primary} />
            </View>
            <Text style={styles.tileLabel} numberOfLines={1}>
              {item.label}
            </Text>
            <Text style={styles.tileHint} numberOfLines={1}>
              {item.hint}
            </Text>
            {counts[item.key] ? (
              <View style={styles.tileCount}>
                <Text style={styles.tileCountText}>{counts[item.key]}</Text>
              </View>
            ) : null}
          </Pressable>
        ))}
      </View>

      <View
        style={styles.ordersBox}
        onLayout={(e) => {
          ordersY.current = e.nativeEvent.layout.y
        }}
      >
        <SectionTitle
          title={`全部订单${orders.length ? `（${orders.length}）` : ''}`}
          action={
            status === 'all' ? null : (
              <Pressable onPress={() => setStatus('all')} hitSlop={8}>
                <Text style={styles.clearFilter}>清除筛选</Text>
              </Pressable>
            )
          }
        />
        <Segmented scroll options={STATUS_OPTIONS} value={status} onChange={setStatus} />

        {ordersQ.loading && !ordersQ.data ? <Loading /> : null}

        {orders.length === 0 && !ordersQ.loading ? (
          <Empty
            title={status === 'all' ? '还没有订单' : `没有「${STATUS_OPTIONS.find((x) => x.value === status)?.label}」的订单`}
            description="客户在小程序下单后会同步到这里"
            actionTitle="补录订单"
            onAction={() => router.push('/(app)/orders/create')}
          />
        ) : (
          orders.map((o) => (
            <OrderCard
              key={o.id}
              order={o}
              nameTail={tails.get(o.id)}
              showContact
              onPress={() => router.push(`/(app)/orders/${o.id}`)}
            />
          ))
        )}
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  hello: { fontSize: 20, fontWeight: '700', color: c.ink },
  helloSub: { fontSize: 12, color: c.muted },
  kpiRow: { flexDirection: 'row', gap: s.sm, alignItems: 'stretch' },
  grid: { flexDirection: 'row', gap: s.sm },
  tile: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 2,
    paddingVertical: s.md,
    paddingHorizontal: s.xs,
    borderRadius: r.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.card,
  },
  tileIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  tileLabel: { fontSize: 13, fontWeight: '700', color: c.ink },
  tileHint: { fontSize: 10, color: c.muted },
  tileCount: {
    position: 'absolute',
    top: 6,
    right: 6,
    minWidth: 18,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: r.pill,
    alignItems: 'center',
    backgroundColor: c.cardDeep,
  },
  tileCountText: { fontSize: 10, fontWeight: '700', color: c.ink2 },
  ordersBox: { gap: s.md, paddingTop: s.xs },
  clearFilter: { fontSize: 12, color: c.muted },
})
