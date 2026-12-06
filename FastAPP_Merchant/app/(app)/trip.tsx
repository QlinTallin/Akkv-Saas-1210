import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { api } from '@/api'
import type { EquipCheck, Order, OrderFull, PlanEquipment } from '@/api/types'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Badge'
import { Empty, ErrorView, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { useQuery } from '@/hooks/useQuery'
import { enqueue, groupByOrder, readQueue, removeQueued } from '@/lib/checkQueue'
import { todayStr, yuan } from '@/lib/format'
import { c, r, s } from '@/theme/tokens'
import { useAccent } from '@/theme/ThemeProvider'

interface Trip {
  order: Order
  full: OrderFull | null
}

const CHECK_LABEL: Record<EquipCheck, string> = {
  none: '未确认',
  packed: '已装包',
  on_site: '现场可用',
  missing: '缺件',
}

/** 行程确认：到现场前把这单要带的东西逐件点一遍 */
export default function Trip() {
  const today = todayStr()
  const a = useAccent()
  const [local, setLocal] = useState<Record<string, EquipCheck>>({})
  const [pending, setPending] = useState(0)
  const [msg, setMsg] = useState('')

  const q = useQuery<Trip[]>(`trip:${today}`, async () => {
    const orders = await api.adminOrders({ date: today })
    const list = orders.filter((o) => o.status !== 'cancelled')
    return Promise.all(
      list.map(async (o) => ({
        order: o,
        full: await api.orderFull(o.id).catch(() => null),
      })),
    )
  })

  const flush = useCallback(async () => {
    const list = await readQueue()
    setPending(list.length)
    if (list.length === 0) return
    for (const [orderId, items] of groupByOrder(list)) {
      try {
        const r = await api.checkEquipment(
          orderId,
          items.map((i) => ({ id: i.itemId, state: i.state, ...(i.note ? { note: i.note } : {}) })),
        )
        await removeQueued(orderId, items.map((i) => i.itemId))
        if (r.missing.length > 0) setMsg(`缺件已上报：${r.missing.join('、')}`)
      } catch {
        // 没网就先留着，下次进来继续发
      }
    }
    setPending((await readQueue()).length)
  }, [])

  useEffect(() => {
    void flush()
  }, [flush])

  async function tick(t: Trip, e: PlanEquipment, state: EquipCheck) {
    const plan = t.full?.plans.find((p) => p.kind === 'studio_plan')
    if (!plan) {
      setMsg('这单还没建计划，先在 Windows 工作台出计划')
      return
    }
    setLocal((prev) => ({ ...prev, [e.id]: state }))
    await enqueue({ orderId: t.order.id, itemId: e.id, state, at: Date.now() })
    setPending((n) => n + 1)
    await flush()
  }

  const trips = q.data ?? []
  const summary = useMemo(() => {
    let total = 0
    let done = 0
    let missing = 0
    for (const t of trips) {
      for (const e of t.full?.equipment ?? []) {
        total += 1
        const st = local[e.id] ?? e.check_state
        if (st === 'packed' || st === 'on_site') done += 1
        if (st === 'missing') missing += 1
      }
    }
    return { total, done, missing }
  }, [trips, local])

  return (
    <Screen refreshing={q.loading} onRefresh={q.reload}>
      <View style={styles.head}>
        <Text style={styles.title}>今日出行</Text>
        <Text style={styles.sub}>
          {today} · {trips.length} 场 · 设备 {summary.done}/{summary.total} 已确认
          {summary.missing > 0 ? ` · 缺 ${summary.missing} 件` : ''}
        </Text>
      </View>

      {pending > 0 ? (
        <Pressable onPress={() => void flush()}>
          <Card style={styles.pending}>
            <Text style={styles.pendingText}>{pending} 条确认待上传（没网也能先点，连上会自动补发）· 点这里重试</Text>
          </Card>
        </Pressable>
      ) : null}

      {msg ? <Text style={[styles.msg, { color: a.primary }]}>{msg}</Text> : null}

      {q.loading && !q.data ? <Loading /> : null}
      {q.error ? <ErrorView message={q.error} onRetry={q.reload} /> : null}
      {!q.loading && !q.error && trips.length === 0 ? (
        <Empty title="今天没有拍摄" description="档期空着，设备就不用确认了。" />
      ) : null}

      {trips.map((t) => {
        const eq = t.full?.equipment ?? []
        const plan = t.full?.plans.find((p) => p.kind === 'studio_plan')
        const doneCount = eq.filter((e) => (local[e.id] ?? e.check_state) !== 'none').length
        return (
          <Card key={t.order.id} style={styles.card}>
            <View style={styles.cardHead}>
              <View style={{ flex: 1 }}>
                <Text style={styles.pkg}>{t.order.packageName}</Text>
                <Text style={styles.meta}>
                  {t.order.slotStart}-{t.order.slotEnd} · {t.order.photographer === 'qinglin' ? '青麟' : '夏七'}
                  {t.order.locationDetail ? ` · ${t.order.locationDetail}` : ''}
                </Text>
              </View>
              <Badge tone={doneCount === eq.length && eq.length > 0 ? 'success' : 'muted'} label={`${doneCount}/${eq.length}`} />
            </View>

            {!plan ? <Text style={styles.hint}>还没建拍摄计划，设备清单是空的。先在 Windows 工作台出计划。</Text> : null}

            {eq.map((e) => {
              const st = local[e.id] ?? e.check_state
              return (
                <View key={e.id} style={styles.eqRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.eqName}>
                      {e.name}
                      {e.custom_label ? <Text style={styles.custom}> 自定义</Text> : null}
                    </Text>
                    <Text style={styles.eqMeta}>
                      {e.role === 'must' ? '必带' : e.role === 'optional' ? '选带' : '备用'}
                      {e.brand ? ` · ${e.brand}` : ''}
                    </Text>
                  </View>
                  <View style={styles.btns}>
                    {(['packed', 'on_site', 'missing'] as EquipCheck[]).map((k) => (
                      <Pressable
                        key={k}
                        onPress={() => void tick(t, e, k)}
                        style={[
                          styles.chip,
                          st === k && (k === 'missing' ? styles.chipBad : styles.chipOn),
                        ]}
                      >
                        <Text style={[styles.chipText, st === k && styles.chipTextOn]}>{CHECK_LABEL[k]}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              )
            })}

            <View style={styles.foot}>
              <Text style={styles.footText}>
                {t.order.contactName} · {t.order.contactPhone}
              </Text>
              <Text style={styles.footText}>
                {yuan(t.order.totalAmount)} / 已收 {yuan(t.order.paidAmount)}
              </Text>
            </View>
          </Card>
        )
      })}

      <Button title="全部重发一次" icon="upload" onPress={() => void flush()} style={{ marginTop: s.sm }} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: 4, marginBottom: s.sm },
  title: { fontSize: 22, fontWeight: '800', color: c.ink },
  sub: { fontSize: 13, color: c.muted, marginTop: 4 },
  pending: { backgroundColor: c.warningSoft, borderWidth: 0 },
  pendingText: { fontSize: 12.5, color: c.warning, fontWeight: '600' },
  msg: { fontSize: 12.5, marginBottom: s.sm },
  card: { marginBottom: s.sm },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  pkg: { fontSize: 15, fontWeight: '700', color: c.ink },
  meta: { fontSize: 12, color: c.muted, marginTop: 2 },
  hint: { fontSize: 12, color: c.muted, marginTop: 4 },
  eqRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
  },
  eqName: { fontSize: 13.5, fontWeight: '600', color: c.ink },
  custom: { fontSize: 11, fontWeight: '400', color: c.muted },
  eqMeta: { fontSize: 11.5, color: c.muted, marginTop: 2 },
  btns: { flexDirection: 'row', gap: 4 },
  chip: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: r.pill,
    backgroundColor: 'rgba(139,147,163,0.12)',
  },
  chipOn: { backgroundColor: c.successSoft },
  chipBad: { backgroundColor: c.dangerSoft },
  chipText: { fontSize: 11, color: c.muted, fontWeight: '600' },
  chipTextOn: { color: c.ink },
  foot: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
  },
  footText: { fontSize: 11.5, color: c.muted },
})
