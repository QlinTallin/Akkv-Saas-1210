import { StyleSheet, View, type ViewProps } from 'react-native'
import { c, r, s } from '@/theme/tokens'

/** 卡片：唯一的容器样式，页面里不要再自己写 backgroundColor + borderRadius */
export function Card({ style, children, ...rest }: ViewProps) {
  return (
    <View {...rest} style={[styles.card, style]}>
      {children}
    </View>
  )
}

export function Inset({ style, children, ...rest }: ViewProps) {
  return (
    <View {...rest} style={[styles.inset, style]}>
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: c.card,
    borderRadius: r.lg,
    padding: s.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(31,36,48,0.06)',
  },
  inset: {
    backgroundColor: c.cardDeep,
    borderRadius: r.md,
    padding: s.md,
  },
})
