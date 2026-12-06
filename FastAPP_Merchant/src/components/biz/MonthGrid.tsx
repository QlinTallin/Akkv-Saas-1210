import { useMemo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { calendarCells, monthTitle, weekdayHeaders } from '@/lib/format'
import { useAccent } from '@/theme/ThemeProvider'
import type { Accent } from '@/theme/accent'
import { c, r, s } from '@/theme/tokens'

export interface Marker {
  text: string
  tone: 'open' | 'full' | 'rest' | 'none'
}

interface Props {
  month: string
  selected?: string
  onSelect: (date: string) => void
  onMonthChange: (delta: number) => void
  markerOf?: (date: string) => Marker
}

/**
 * 月历。格子宽度用 flex 平分（不写百分比、不用列数变量），
 * 因为「用变量拼样式」在小程序和 RN 里都容易在某台设备上塌掉。
 */
export function MonthGrid({ month, selected, onSelect, onMonthChange, markerOf }: Props) {
  const a = useAccent()
  const styles = useMemo(() => makeStyles(a), [a])
  const cells = calendarCells(month)
  const today = new Date()
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
    today.getDate(),
  ).padStart(2, '0')}`
  const markerColor: Record<Marker['tone'], string> = {
    open: a.primary,
    full: c.muted,
    rest: '#cfd4dd',
    none: 'transparent',
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Pressable onPress={() => onMonthChange(-1)} hitSlop={12}>
          <Text style={styles.nav}>‹</Text>
        </Pressable>
        <Text style={styles.title}>{monthTitle(month)}</Text>
        <Pressable onPress={() => onMonthChange(1)} hitSlop={12}>
          <Text style={styles.nav}>›</Text>
        </Pressable>
      </View>

      <View style={styles.row}>
        {weekdayHeaders().map((w) => (
          <Text key={w} style={styles.weekday}>
            {w}
          </Text>
        ))}
      </View>

      <View style={styles.grid}>
        {cells.map((cell, index) => {
          if (!cell.date) return <View key={`blank-${index}`} style={styles.cell} />
          const active = selected === cell.date
          const isToday = todayStr === cell.date
          const marker = markerOf?.(cell.date) ?? { text: '', tone: 'none' as const }
          const dim = marker.tone === 'rest' || marker.tone === 'full'
          return (
            <Pressable key={cell.date} style={styles.cell} onPress={() => onSelect(cell.date)}>
              <View style={[styles.box, active && styles.boxActive]}>
                <Text
                  style={[
                    styles.day,
                    dim && styles.dayDim,
                    isToday && !active && styles.dayToday,
                    active && styles.dayActive,
                  ]}
                >
                  {cell.day}
                </Text>
                {marker.text ? (
                  <Text
                    style={[
                      styles.marker,
                      { color: active ? a.primaryInk : markerColor[marker.tone] },
                    ]}
                  >
                    {marker.text}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}

const makeStyles = (a: Accent) =>
  StyleSheet.create({
    wrap: { gap: s.sm },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: s.sm },
    nav: { fontSize: 24, color: c.ink2, paddingHorizontal: s.md },
    title: { fontSize: 15, fontWeight: '700', color: c.ink },
    row: { flexDirection: 'row' },
    weekday: { flex: 1, textAlign: 'center', fontSize: 11, color: c.muted },
    grid: { flexDirection: 'row', flexWrap: 'wrap' },
    cell: { width: '14.2857%', paddingVertical: 2, alignItems: 'center' },
    box: {
      width: '100%',
      maxWidth: 44,
      height: 46,
      borderRadius: r.sm,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 1,
    },
    boxActive: { backgroundColor: a.primary },
    day: { fontSize: 14, color: c.ink },
    dayDim: { color: '#b3b9c4' },
    dayToday: { color: a.primary, fontWeight: '700' },
    dayActive: { color: a.primaryInk, fontWeight: '700' },
    marker: { fontSize: 9 },
  })
