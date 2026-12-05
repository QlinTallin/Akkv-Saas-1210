import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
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
  style,
}: Props) {
  const off = disabled || loading
  return (
    <Pressable
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [
        styles.base,
        size === 'lg' && styles.lg,
        block && styles.block,
        VARIANTS[variant].box,
        pressed && !off && styles.pressed,
        off && styles.off,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'primary' || variant === 'danger' ? c.white : c.ink2} />
      ) : (
        <Text style={[styles.text, VARIANTS[variant].text, size === 'lg' && styles.textLg]}>
          {title}
        </Text>
      )}
    </Pressable>
  )
}

const VARIANTS: Record<Variant, { box: object; text: object }> = {
  primary: { box: { backgroundColor: c.primary }, text: { color: c.white } },
  default: { box: { backgroundColor: c.cardDeep }, text: { color: c.ink2 } },
  ghost: { box: { backgroundColor: 'transparent' }, text: { color: c.ink2 } },
  danger: { box: { backgroundColor: c.dangerSoft }, text: { color: c.danger } },
}

const styles = StyleSheet.create({
  base: {
    height: 40,
    paddingHorizontal: s.lg,
    borderRadius: r.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  lg: { height: 48, borderRadius: r.lg },
  block: { alignSelf: 'stretch' },
  pressed: { opacity: 0.75 },
  off: { opacity: 0.5 },
  text: { fontSize: 14, fontWeight: '600' },
  textLg: { fontSize: 16 },
})
