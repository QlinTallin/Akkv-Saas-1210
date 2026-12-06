import { useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { ScheduleCalendar } from '@/components/biz/ScheduleCalendar'
import { OrderCard } from '@/components/biz/OrderCard'
import { Card } from '@/components/ui/Card'
import { Empty, ErrorView, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { Segmented } from '@/components/ui/Segmented'
import { api } from '@/api'
import { useQuery } from '@/hooks/useQuery'
import { addMonths, dateLabel, hhmm, todayStr } from '@/lib/format'
import type { Photographer } from '@/api/types'
import { c, s } from '@/theme/tokens'
import { useAccent } from '@/theme/ThemeProvider'

const WHO: { value: Photographer; label: string }[] = [
  { value: 'qinglin', label: '青麟' },
  { value: 'xiaqi', label: '夏七' },
]

export default function Schedule() {
  const router = useRouter()
  const a = useAccent()
  const [who, setWho] = useState<Photographer>('qinglin')
  const [month, setMonth] = useState(todayStr().slice(0, 7))
  const [date, setDate] = useState(todayStr())

  const q = useQuery(`schedules:${who}:${month}`, () => api.adminSchedules(month, who))
  const orders = useQuery(`orders:date:${date}`, () => api.adminOrders({ date }))

  const day = q.data?.find((d) => d.date === date)
  const dayOrders = orders.data ?? []

  return (
    <Screen refreshing={q.loading} onRefresh={() => { q.reload(); orders.reload() }}>
      <Segmented options={WHO} value={who} onChange={setWho} />

      <Card>
        <ScheduleCalendar
          month={month}
          days={q.data ?? []}
          selected={date}
          onSelect={setDate}
          onMonthChange={(delta) => setMonth((m) => addMonths(m, delta))}
        />
      </Card>

      <Text style={styles.section}>{dateLabel(date)}</Text>

      {q.loading && !q.data ? <Loading /> : null}
      {q.error ? <ErrorView message={q.error} onRetry={q.reload} /> : null}
      {!q.loading && !q.error && !day ? <Empty title="这天没有排期" /> : null}

      {day ? (
        <View style={styles.slots}>
          {day.slots.map((slot) => {
            const left = Math.max(0, slot.capacity - slot.booked)
            return (
              <Card key={slot.start} style={styles.slot}>
                <Text style={styles.slotTime}>
                  {hhmm(slot.start)}-{hhmm(slot.end)}
                </Text>
                <Text style={[styles.slotLeft, { color: a.primary }, left === 0 && styles.full]}>
                  {left === 0 ? '已满' : `剩 ${left} 位`}
                </Text>
              </Card>
            )
          })}
        </View>
      ) : null}

      <Text style={styles.section}>这天的订单</Text>
      {dayOrders.length ? (
        dayOrders.map((o) => (
          <OrderCard key={o.id} order={o} showContact onPress={() => router.push(`/order/${o.id}`)} />
        ))
      ) : (
        <Empty title="这天还没有订单" description="客户约进来后会出现在这里。" />
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  section: { fontSize: 15, fontWeight: '700', color: c.ink, marginTop: s.xs },
  slots: { flexDirection: 'row', gap: s.sm },
  slot: { flex: 1, padding: s.md, gap: 2 },
  slotTime: { fontSize: 13, fontWeight: '600', color: c.ink },
  slotLeft: { fontSize: 11 },
  full: { color: c.muted },
})
