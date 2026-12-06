import { useMemo } from 'react'
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native'
import { useAccent } from '@/theme/ThemeProvider'
import type { Accent } from '@/theme/accent'
import { c, r, s } from '@/theme/tokens'

interface Option<T extends string> {
  value: T
  label: string
  count?: number
}

interface Props<T extends string> {
  options: Option<T>[]
  value: T
  onChange: (v: T) => void
  /** 选项多时横向滚动（如月份、品牌），少时平分宽度 */
  scroll?: boolean
}

export function Segmented<T extends string>({ options, value, onChange, scroll }: Props<T>) {
  const a = useAccent()
  const styles = useMemo(() => makeStyles(a), [a])
  const items = options.map((opt) => {
    const active = opt.value === value
    return (
      <Pressable
        key={opt.value}
        onPress={() => onChange(opt.value)}
        style={[styles.item, scroll && styles.itemAuto, active ? styles.active : styles.idle]}
      >
        <Text style={[styles.text, active && styles.textActive]}>
          {opt.label}
          {typeof opt.count === 'number' ? ` ${opt.count}` : ''}
        </Text>
      </Pressable>
    )
  })

  if (scroll) {
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {items}
      </ScrollView>
    )
  }
  return <ScrollView horizontal={false} contentContainerStyle={styles.row}>{items}</ScrollView>
}

const makeStyles = (a: Accent) =>
  StyleSheet.create({
    row: { flexDirection: 'row', gap: s.sm, paddingVertical: 2, flexWrap: 'wrap' },
    item: {
      paddingHorizontal: s.md,
      paddingVertical: 8,
      borderRadius: r.pill,
      flexGrow: 1,
      alignItems: 'center',
    },
    itemAuto: { flexGrow: 0 },
    active: { backgroundColor: a.primary },
    idle: { backgroundColor: c.cardDeep },
    text: { fontSize: 13, color: c.ink2, fontWeight: '600' },
    textActive: { color: a.primaryInk },
  })
