import { StyleSheet, Text, View } from 'react-native'
import { FLOW, STATUS, type OrderStatus } from '@/lib/order-status'
import { c, r, s } from '@/theme/tokens'

/** 六态进度条：已取消不进条，只显示一个灰条 */
export function StageBar({ status }: { status: OrderStatus }) {
  if (status === 'cancelled') {
    return (
      <View style={styles.cancelled}>
        <Text style={styles.cancelledText}>订单已取消，档期与优惠券已释放</Text>
      </View>
    )
  }
  const current = STATUS[status].step
  return (
    <View style={styles.wrap}>
      {FLOW.map((s0, i) => {
        const step = i + 1
        const done = step <= current
        return (
          <View key={s0} style={styles.item}>
            <View style={styles.lineRow}>
              <View style={[styles.dot, done && styles.dotOn]} />
              {i < FLOW.length - 1 ? <View style={[styles.bar, step < current && styles.barOn]} /> : null}
            </View>
            <Text style={[styles.label, done && styles.labelOn]} numberOfLines={1}>
              {STATUS[s0].label}
            </Text>
          </View>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', paddingTop: s.sm },
  item: { flex: 1, alignItems: 'center', gap: 6 },
  lineRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', justifyContent: 'center' },
  dot: { width: 9, height: 9, borderRadius: r.pill, backgroundColor: c.border },
  dotOn: { backgroundColor: c.primary },
  bar: { flex: 1, height: 2, backgroundColor: c.border },
  barOn: { backgroundColor: c.primary },
  label: { fontSize: 10, color: c.muted, textAlign: 'center' },
  labelOn: { color: c.primary, fontWeight: '600' },
  cancelled: { paddingVertical: s.md },
  cancelledText: { fontSize: 13, color: c.muted },
})
