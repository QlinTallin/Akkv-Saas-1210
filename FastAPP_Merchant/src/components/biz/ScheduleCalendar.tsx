import { StyleSheet, Text, View } from 'react-native'
import { MonthGrid } from './MonthGrid'
import type { ScheduleDay } from '@/api/types'
import { useAccent } from '@/theme/ThemeProvider'
import { c, r, s } from '@/theme/tokens'

interface Props {
  month: string
  days: ScheduleDay[]
  selected: string
  onSelect: (date: string) => void
  onMonthChange: (delta: number) => void
}

export function ScheduleCalendar({ month, days, selected, onSelect, onMonthChange }: Props) {
  const a = useAccent()
  return (
    <View style={styles.wrap}>
      <MonthGrid
        month={month}
        selected={selected}
        onSelect={onSelect}
        onMonthChange={onMonthChange}
        markerOf={(date) => {
          const day = days.find((d) => d.date === date)
          if (!day) return { text: '', tone: 'none' as const }
          if (day.status === 'rest') return { text: '休', tone: 'rest' as const }
          const open = day.slots.filter((x) => x.status === 'open').length
          if (open === 0) return { text: '满', tone: 'full' as const }
          return { text: String(open), tone: 'open' as const }
        }}
      />
      <View style={styles.legend}>
        <LegendItem color={a.primary} label="有档期" />
        <LegendItem color={c.muted} label="已满" />
        <LegendItem color="#cfd4dd" label="休息" />
      </View>
    </View>
  )
}

function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: s.sm },
  legend: { flexDirection: 'row', gap: s.lg, paddingTop: s.xs },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dot: { width: 7, height: 7, borderRadius: r.pill },
  legendText: { fontSize: 12, color: c.muted },
})
