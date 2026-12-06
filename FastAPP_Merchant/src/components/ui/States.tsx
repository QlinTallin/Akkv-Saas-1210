import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { Button } from './Button'
import { useAccent } from '@/theme/ThemeProvider'
import { c, s } from '@/theme/tokens'

export function Loading({ label = '加载中…' }: { label?: string }) {
  const a = useAccent()
  return (
    <View style={styles.center}>
      <ActivityIndicator color={a.primary} />
      <Text style={styles.muted}>{label}</Text>
    </View>
  )
}

export function Empty({
  title,
  description,
  actionTitle,
  onAction,
}: {
  title: string
  description?: string
  actionTitle?: string
  onAction?: () => void
}) {
  return (
    <View style={styles.center}>
      <Text style={styles.title}>{title}</Text>
      {description ? <Text style={styles.muted}>{description}</Text> : null}
      {actionTitle && onAction ? <Button title={actionTitle} onPress={onAction} /> : null}
    </View>
  )
}

export function ErrorView({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={styles.center}>
      <Text style={styles.title}>没能加载</Text>
      <Text style={styles.muted}>{message}</Text>
      {onRetry ? <Button title="重试" variant="primary" onPress={onRetry} /> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  center: { paddingVertical: 48, paddingHorizontal: s.xl, alignItems: 'center', gap: s.md },
  title: { fontSize: 15, fontWeight: '700', color: c.ink },
  muted: { fontSize: 13, color: c.muted, textAlign: 'center', lineHeight: 20 },
})
