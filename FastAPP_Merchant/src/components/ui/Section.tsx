import React, { type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { c, r, s } from '@/theme/tokens'
import { Icon, type IconName } from './Icon'

/** 原版每个区块的标题行：左边粗体标题，右边可选动作按钮 */
export function SectionTitle({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <View style={styles.titleRow}>
      <Text style={styles.title}>{title}</Text>
      {action ?? null}
    </View>
  )
}

/** 小号说明文字（原版 px5 text-xs text-muted-foreground） */
export function Hint({ children }: { children: ReactNode }) {
  return <Text style={styles.hint}>{children}</Text>
}

/** 「我的」页那种设置行：图标 + 标题 + 说明 + 右侧箭头 */
export function InfoRow({
  icon,
  label,
  hint,
  right,
  onPress,
  disabled,
}: {
  icon?: IconName
  label: string
  hint?: string
  right?: ReactNode
  onPress?: () => void
  disabled?: boolean
}) {
  const body = (
    <View style={[styles.row, disabled && { opacity: 0.5 }]}>
      {icon ? (
        <View style={styles.rowIcon}>
          <Icon name={icon} size={20} color={onPress ? c.primary : c.muted} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <Text style={styles.rowLabel}>{label}</Text>
        {hint ? <Text style={styles.rowHint}>{hint}</Text> : null}
      </View>
      {right ?? <Icon name="chevron-right" size={18} color={c.muted} />}
    </View>
  )
  if (!onPress) return body
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button">
      {body}
    </Pressable>
  )
}

/** 后端暂时没有的能力：画出来、明确标出、按钮禁用，不用假数据 */
export function MissingApi({ detail }: { detail?: string }) {
  return (
    <View style={styles.missing}>
      <Icon name="alert-circle" size={18} color={c.warning} />
      <Text style={styles.missingText}>
        后端暂未提供此接口{detail ? `：${detail}` : ''}
      </Text>
    </View>
  )
}

/** 数值卡（工作台 / 我的顶部） */
export function Kpi({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <View style={styles.kpi}>
      <Text style={[styles.kpiValue, tone ? { color: tone } : null]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={styles.kpiLabel} numberOfLines={1}>
        {label}
      </Text>
    </View>
  )
}

/** 原版每个页顶部的标题行：圆形图标 + 标题 + 副标题 + 右侧动作 */
export function PageHeader({
  icon,
  title,
  subtitle,
  right,
}: {
  icon: IconName
  title: string
  subtitle?: string
  right?: ReactNode
}) {
  return (
    <View style={styles.header}>
      <View style={styles.headerIcon}>
        <Icon name={icon} size={22} color={c.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.headerTitle}>{title}</Text>
        {subtitle ? <Text style={styles.headerSub}>{subtitle}</Text> : null}
      </View>
      {right ?? null}
    </View>
  )
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s.md,
    paddingHorizontal: s.lg,
    paddingTop: s.md,
    paddingBottom: s.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
    backgroundColor: c.bg,
  },
  headerIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.card,
  },
  headerTitle: { fontSize: 20, fontWeight: '700', color: c.ink },
  headerSub: { fontSize: 12, color: c.muted, marginTop: 2 },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: s.sm,
  },
  title: { fontSize: 15, fontWeight: '700', color: c.ink },
  hint: { fontSize: 12, color: c.muted, lineHeight: 18 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s.md,
    paddingVertical: s.md,
    paddingHorizontal: s.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: r.md,
    backgroundColor: c.cardDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowLabel: { fontSize: 14, fontWeight: '600', color: c.ink },
  rowHint: { fontSize: 12, color: c.muted, marginTop: 2 },
  missing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s.sm,
    paddingVertical: s.md,
    paddingHorizontal: s.md,
    borderRadius: r.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    borderStyle: 'dashed',
    backgroundColor: c.warningSoft,
  },
  missingText: { flex: 1, fontSize: 12, color: c.warning, lineHeight: 18 },
  kpi: {
    flex: 1,
    minWidth: 0,
    borderRadius: r.lg,
    backgroundColor: c.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    paddingVertical: s.md,
    paddingHorizontal: s.sm,
    alignItems: 'center',
    gap: 2,
  },
  kpiValue: { fontSize: 20, fontWeight: '700', color: c.ink },
  kpiLabel: { fontSize: 11, color: c.muted },
})
