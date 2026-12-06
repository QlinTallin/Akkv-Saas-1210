import { useMemo } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native'
import { Icon, type IconName } from './Icon'
import { useAccent } from '@/theme/ThemeProvider'
import type { Accent } from '@/theme/accent'
import { c, r, s } from '@/theme/tokens'

type Variant = 'primary' | 'default' | 'ghost' | 'danger'
type Size = 'md' | 'lg'

interface Props {
  title: string
  onPress?: () => void
  variant?: Variant
  size?: Size
  disabled?: boolean
  loading?: boolean
  block?: boolean
  /** 左侧线性图标（见 components/ui/Icon.tsx） */
  icon?: IconName
  style?: object
}

export function Button({
  title,
  onPress,
  variant = 'default',
  size = 'md',
  disabled,
  loading,
  block,
  icon,
  style,
}: Props) {
  const a = useAccent()
  const styles = useMemo(() => makeStyles(a), [a])
  const off = disabled || loading
  // primary 的文字/图标颜色取决于这套强调色：深色强调色要用深色 ink，否则白字读不清
  const fg = variant === 'primary' ? a.primaryInk : variant === 'danger' ? c.danger : c.ink2
  return (
    <Pressable
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [
        styles.base,
        size === 'lg' && styles.lg,
        block && styles.block,
        styles[variant],
        pressed && !off && styles.pressed,
        off && styles.off,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {icon ? <Icon name={icon} size={size === 'lg' ? 19 : 17} color={fg} strokeWidth={1.7} /> : null}
          <Text style={[styles.text, { color: fg }, size === 'lg' && styles.textLg]}>{title}</Text>
        </>
      )}
    </Pressable>
  )
}

const makeStyles = (a: Accent) =>
  StyleSheet.create({
    base: {
      height: 40,
      paddingHorizontal: s.lg,
      borderRadius: r.md,
      alignItems: 'center',
      justifyContent: 'center',
      flexDirection: 'row',
      gap: 6,
    },
    lg: { height: 48, borderRadius: r.lg },
    block: { alignSelf: 'stretch' },
    pressed: { opacity: 0.75 },
    off: { opacity: 0.5 },
    text: { fontSize: 14, fontWeight: '600' },
    textLg: { fontSize: 16 },
    primary: { backgroundColor: a.primary },
    default: { backgroundColor: c.cardDeep },
    ghost: { backgroundColor: 'transparent' },
    danger: { backgroundColor: c.dangerSoft },
  })
