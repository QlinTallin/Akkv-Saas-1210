import { useMemo } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useAccent } from '@/theme/ThemeProvider'
import type { Accent } from '@/theme/accent'
import { c, r } from '@/theme/tokens'

export type Tone = 'primary' | 'secondary' | 'success' | 'warning' | 'danger' | 'muted'

/**
 * 角标用「内联的 rgba 底色」而不是带透明度的主题色：
 * 小程序端上次就是因为 `bg-primary/12` 没被生成，结果只剩文字没有底色。
 * RN 里没有 tailwind，但这个教训值得保留：颜色写死在这里，可预期。
 *
 * 只有 primary tone 跟着强调色走；secondary 是流程中性色（拷贝中/拷贝完成），
 * 不随主题变，避免"换个色整个流程都变紫"。
 */
export function Badge({ tone = 'muted', label }: { tone?: Tone; label: string }) {
  const a = useAccent()
  const t = useMemo(() => tonesOf(a), [a])[tone]
  return (
    <View style={[styles.wrap, { backgroundColor: t.bg }]}>
      <Text style={[styles.text, { color: t.fg }]}>{label}</Text>
    </View>
  )
}

const tonesOf = (a: Accent): Record<Tone, { bg: string; fg: string }> => ({
  primary: { bg: a.primarySoft, fg: a.primary },
  secondary: { bg: c.secondarySoft, fg: c.secondary },
  success: { bg: c.successSoft, fg: c.success },
  warning: { bg: c.warningSoft, fg: c.warning },
  danger: { bg: c.dangerSoft, fg: c.danger },
  muted: { bg: 'rgba(139,147,163,0.14)', fg: c.muted },
})

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: r.pill,
    alignSelf: 'flex-start',
  },
  text: { fontSize: 12, fontWeight: '600' },
})
