import { useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Button } from '@/components/ui/Button'
import { Sheet } from '@/components/ui/Sheet'
import { MonthGrid } from './MonthGrid'
import { api } from '@/api'
import { useQuery } from '@/hooks/useQuery'
import { addMonths, hhmm } from '@/lib/format'
import type { Photographer } from '@/api/types'
import { useAccent } from '@/theme/ThemeProvider'
import type { Accent } from '@/theme/accent'
import { c, r, s } from '@/theme/tokens'

interface Props {
  open: boolean
  onClose: () => void
  photographer: Photographer
  currentDate: string
  onSubmit: (date: string, slotStart: string, slotEnd: string) => Promise<void>
}

/** 改签：只有在这个弹层里才需要拉排期，所以查询跟着 open 开关 */
export function RescheduleSheet({ open, onClose, photographer, currentDate, onSubmit }: Props) {
  const a = useAccent()
  const styles = useMemo(() => makeStyles(a), [a])
  const [month, setMonth] = useState(currentDate.slice(0, 7))
  const [date, setDate] = useState(currentDate)
  const [slot, setSlot] = useState<{ start: string; end: string } | null>(null)

  const q = useQuery(`schedules:${photographer}:${month}`, () => api.adminSchedules(month, photographer), {
    enabled: open,
    refreshOnFocus: false,
  })
  const day = q.data?.find((d) => d.date === date)

  return (
    <Sheet
      open={open}
      title="改签到新的档期"
      onClose={onClose}
      footer={
        <Button
          title="确认改签"
          variant="primary"
          size="lg"
          block
          disabled={!slot}
          onPress={() => slot && onSubmit(date, slot.start, slot.end)}
        />
      }
    >
      <MonthGrid
        month={month}
        selected={date}
        onSelect={(d) => {
          setDate(d)
          setSlot(null)
        }}
        onMonthChange={(delta) => setMonth((m) => addMonths(m, delta))}
        markerOf={(d) => {
          const item = q.data?.find((x) => x.date === d)
          if (!item) return { text: '', tone: 'none' as const }
          if (item.status === 'rest') return { text: '休', tone: 'rest' as const }
          const openCount = item.slots.filter((x) => x.status === 'open').length
          return openCount ? { text: String(openCount), tone: 'open' as const } : { text: '满', tone: 'full' as const }
        }}
      />

      <View style={styles.slots}>
        {(day?.slots ?? []).map((x) => {
          const active = slot?.start === x.start
          const disabled = x.status === 'full'
          return (
            <Pressable
              key={x.start}
              disabled={disabled}
              onPress={() => setSlot({ start: x.start, end: x.end })}
              style={[styles.slot, active && styles.slotActive, disabled && styles.slotOff]}
            >
              <Text style={[styles.slotText, active && styles.slotTextActive]}>
                {hhmm(x.start)}-{hhmm(x.end)}
              </Text>
              <Text style={[styles.slotMeta, active && styles.slotTextActive]}>
                {disabled ? '已满' : `剩 ${Math.max(0, x.capacity - x.booked)}`}
              </Text>
            </Pressable>
          )
        })}
        {!day ? <Text style={styles.hint}>这天没有排期</Text> : null}
      </View>
    </Sheet>
  )
}

const makeStyles = (a: Accent) =>
  StyleSheet.create({
    slots: { flexDirection: 'row', flexWrap: 'wrap', gap: s.sm },
    slot: {
      width: '48%',
      paddingVertical: 10,
      paddingHorizontal: s.md,
      borderRadius: r.md,
      backgroundColor: c.cardDeep,
      gap: 2,
    },
    slotActive: { backgroundColor: a.primary },
    slotOff: { opacity: 0.45 },
    slotText: { fontSize: 14, fontWeight: '600', color: c.ink },
    slotTextActive: { color: a.primaryInk },
    slotMeta: { fontSize: 11, color: c.muted },
    hint: { fontSize: 12, color: c.muted },
  })
