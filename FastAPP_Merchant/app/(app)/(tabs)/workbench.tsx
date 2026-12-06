import { useMemo, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import type { Order } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { OrderCard, nameTails } from '@/components/biz/OrderCard'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Icon, type IconName } from '@/components/ui/Icon'
import { Hint, Kpi, PageHeader, SectionTitle } from '@/components/ui/Section'
import { Segmented } from '@/components/ui/Segmented'
import { Empty, ErrorView, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { useQuery } from '@/hooks/useQuery'
import { dateLabel, todayStr, yuan } from '@/lib/format'
import { FLOW, STATUS, type OrderStatus } from '@/lib/order-status'
import { c, r, s } from '@/theme/tokens'
import { useAccent } from '@/theme/ThemeProvider'

/** 现场拍摄中 / 待拷卡：只用于「待处理」KPI */
const SHOOTING = new Set(['waiting_shoot', 'copying'])

/**
 * 要交付 = 试修待确认 / 待付尾款。
 * 这两态在状态链上都排在「拷贝完成」之后，本身就代表已经拍完；
 * 不再额外要求 copiedAt 存在——老订单可能没有这个时间戳，不能因此把它们藏掉。
 */
const NEEDS_DELIVERY = new Set<OrderStatus>(['retouch_review', 'pending_balance'])

/** 「今天」视图卡片右侧的小标记 */
type DayMark = 'shoot' | 'deliver'
function dayMark(o: Order): DayMark | null {
  if (NEEDS_DELIVERY.has(o.status)) return 'deliver'
  if (o.status === 'waiting_shoot') return 'shoot'
  return null
}

/**
 * 工作台三格导航（2026-12-06 调整）：
 * 「现场拍摄」整块删除——它没有独立意义，到场打卡与计时都在订单详情里；
 * 三格点击都是直接跳转 / 滚动到目标，不再"展开在下方、还要从顶部往下滑"。
 *
 * 2026-12-06 再调整：全部订单从「档期管理」搬到这里，工作台底部是订单区。
 *
 * 2026-12-06 三调：用户反馈「器材清单点进去还要往下滑很久才到」，把第三格
 * 「设备清单」换成「当日订单」——手机端先看今天要拍 / 要交付的；
 * 设备库入口不再放工作台，收在「我的 › 设备与资产」（profile.tsx，不重复加）。
 */
type Section = 'delivery' | 'all' | 'today'

const SECTIONS: Array<{ key: Section; label: string; icon: IconName; hint: string }> = [
  { key: 'delivery', label: '交付管理', icon: 'upload', hint: '试修 / 成片' },
  { key: 'all', label: '全部订单', icon: 'orders', hint: '筛选与历史' },
  { key: 'today', label: '当日订单', icon: 'schedule', hint: '今天要拍 / 交付' },
]

/** 订单区日期范围：今天 = 今天拍摄 + 待交付；全部 = 历史全量 */
type Scope = 'today' | 'all'
const SCOPE_OPTIONS: Array<{ value: Scope; label: string }> = [
  { value: 'today', label: '今天' },
  { value: 'all', label: '全部' },
]

/** 订单区状态筛选：全部 + 交付流程八态 + 已取消（全部来自 order-status 单一真源） */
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
  // 默认「今天」：用户要的是先看今天要拍 / 要交付的单
  const [scope, setScope] = useState<Scope>('today')

  const todayQ = useQuery('orders:today', () => api.adminOrders({ filter: 'today' }), { ttl: 10_000 })
  /**
   * 一次取回全部订单（后端默认 300 条，按拍摄日期倒序）。
   * 「今天」视图要把「今天拍摄」和「任何日期但还待交付」合并，后端没有对应 filter；
   * 状态筛选也放本地做，切八个状态时不再每个状态各打一次接口。
   */
  const allQ = useQuery('orders:workbench:all', () => api.adminOrders({}), { ttl: 10_000 })

  const todayOrders = todayQ.data ?? []
  const allOrders = allQ.data ?? []

  /**
   * 今天要看的单 = 拍摄日期是今天（不管现在走到哪一态）+ 任何日期但还在待交付的。
   * 排序：要拍 → 要交付 → 今天其余单；同组按拍摄日期、时段升序。
   */
  const todayPick = useMemo(() => {
    const byId = new Map<string, Order>()
    for (const o of todayOrders) byId.set(o.id, o)
    for (const o of allOrders) if (NEEDS_DELIVERY.has(o.status)) byId.set(o.id, o)
    const group = (o: Order) => (dayMark(o) === 'shoot' ? 0 : dayMark(o) === 'deliver' ? 1 : 2)
    return [...byId.values()].sort(
      (x, y) =>
        group(x) - group(y) ||
        x.scheduledDate.localeCompare(y.scheduledDate) ||
        x.slotStart.localeCompare(y.slotStart),
    )
  }, [todayOrders, allOrders])

  const orders = useMemo(() => {
    const base = scope === 'today' ? todayPick : allOrders
    return status === 'all' ? base : base.filter((o) => o.status === status)
  }, [scope, todayPick, allOrders, status])

  const shooting = useMemo(() => todayOrders.filter((o) => SHOOTING.has(o.status)), [todayOrders])
  const delivering = useMemo(() => todayOrders.filter((o) => NEEDS_DELIVERY.has(o.status)), [todayOrders])
  const paidToday = todayOrders.reduce((sum, o) => sum + o.paidAmount, 0)
  const tails = useMemo(() => nameTails(orders), [orders])

  const counts: Partial<Record<Section, number>> = {
    delivery: delivering.length,
    all: allOrders.length,
    today: todayPick.length,
  }

  /** 交付管理 → 交付列表；全部订单 / 当日订单 → 滚到下方订单区，并切到对应日期范围 */
  function open(key: Section) {
    if (key === 'delivery') return router.push('/(app)/delivery')
    setScope(key)
    scrollRef.current?.scrollTo({ y: Math.max(0, ordersY.current - s.sm), animated: true })
  }

  // 两个查询任一失败都算错误；错误时不再无限转圈，直接给重试
  const queryError = todayQ.error ?? allQ.error
  const loading = !queryError && (!todayQ.data || !allQ.data)
  const scopeTitle = scope === 'today' ? '当日订单' : '全部订单'
  const statusLabel = STATUS_OPTIONS.find((x) => x.value === status)?.label
  const emptyTitle =
    scope === 'today'
      ? status === 'all'
        ? '今天没有要拍或要交付的订单'
        : `今天没有「${statusLabel}」的订单`
      : status === 'all'
        ? '还没有订单'
        : `没有「${statusLabel}」的订单`
  const emptyDescription =
    scope === 'today' ? '今天没有拍摄，也没有待试修 / 待付尾款的单' : '客户在小程序下单后会同步到这里'

  return (
    <Screen
      scrollRef={scrollRef}
      onRefresh={() => {
        todayQ.reload()
        allQ.reload()
      }}
      refreshing={todayQ.loading || allQ.loading}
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
          title={`${scopeTitle}${orders.length ? `（${orders.length}）` : ''}`}
          action={
            status === 'all' ? null : (
              <Pressable onPress={() => setStatus('all')} hitSlop={8}>
                <Text style={styles.clearFilter}>清除筛选</Text>
              </Pressable>
            )
          }
        />
        {/* 日期范围：默认今天；点第三格「当日订单」也会切到这里 */}
        <Segmented options={SCOPE_OPTIONS} value={scope} onChange={setScope} />
        <Segmented scroll options={STATUS_OPTIONS} value={status} onChange={setStatus} />
        {scope === 'today' ? <Hint>今天 = 拍摄日期是今天，或待试修 / 待付尾款的单</Hint> : null}

        {queryError ? (
          <ErrorView
            message={queryError}
            onRetry={() => {
              todayQ.reload()
              allQ.reload()
            }}
          />
        ) : loading ? (
          <Loading />
        ) : orders.length === 0 ? (
          <Empty
            title={emptyTitle}
            description={emptyDescription}
            actionTitle="补录订单"
            onAction={() => router.push('/(app)/orders/create')}
          />
        ) : (
          orders.map((o) => (
            <OrderCard
              key={o.id}
              order={o}
              nameTail={tails.get(o.id)}
              marker={scope === 'today' ? dayMark(o) : null}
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
