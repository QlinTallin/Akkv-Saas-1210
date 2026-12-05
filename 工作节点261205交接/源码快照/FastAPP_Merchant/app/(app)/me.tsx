import { useRouter } from 'expo-router'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Screen } from '@/components/ui/Screen'
import { useAuth } from '@/auth/AuthProvider'
import { api } from '@/api'
import { getApiBase } from '@/lib/storage'
import { useQuery } from '@/hooks/useQuery'
import { c, s } from '@/theme/tokens'

export default function Me() {
  const router = useRouter()
  const { user, logout } = useAuth()
  const orders = useQuery('orders:all', () => api.adminOrders({}))

  const list = orders.data ?? []
  const counts = {
    total: list.length,
    todo: list.filter((o) => ['waiting_shoot', 'waiting_retouch', 'pending_balance'].includes(o.status)).length,
    done: list.filter((o) => o.status === 'delivered').length,
  }

  return (
    <Screen>
      <Card style={styles.user}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{(user?.nickname ?? '商').slice(0, 1)}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{user?.nickname ?? '未登录'}</Text>
          <Text style={styles.meta}>
            {user?.role === 'admin' ? '管理员' : '摄影师'} · {user?.phone ?? ''}
          </Text>
        </View>
      </Card>

      <View style={styles.stats}>
        <Stat label="订单总数" value={counts.total} />
        <Stat label="待处理" value={counts.todo} />
        <Stat label="已交付" value={counts.done} />
      </View>

      <Card style={styles.list}>
        <Row label="券码核销" onPress={() => router.push('/coupons')} />
        <Row label="全部订单" onPress={() => router.push('/(app)/orders')} />
        <Row label="排期管理" onPress={() => router.push('/(app)/schedule')} />
      </Card>

      <Card style={styles.list}>
        <Row
          label="测试后端连接"
          onPress={async () => {
            try {
              const h = await api.health()
              Alert.alert('后端正常', `服务器时间：${h.time}`)
            } catch (e) {
              Alert.alert('连不上后端', e instanceof Error ? e.message : '未知错误')
            }
          }}
        />
        <View style={styles.row}>
          <Text style={styles.rowLabel}>后端地址</Text>
          <Text style={styles.rowValue} numberOfLines={1}>
            {getApiBase()}
          </Text>
        </View>
      </Card>

      <Button
        title="退出登录"
        variant="danger"
        block
        onPress={() =>
          Alert.alert('退出登录', '退出后要重新用手机号验证码登录', [
            { text: '取消', style: 'cancel' },
            { text: '退出', style: 'destructive', onPress: () => void logout() },
          ])
        }
      />
      <Text style={styles.footer}>两小只摄影 · 商家端 v1.0.0</Text>
    </Screen>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <Card style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </Card>
  )
}

function Row({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  user: { flexDirection: 'row', alignItems: 'center', gap: s.md },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: c.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 18, fontWeight: '700', color: c.primary },
  name: { fontSize: 16, fontWeight: '700', color: c.ink },
  meta: { fontSize: 12, color: c.muted, marginTop: 2 },
  stats: { flexDirection: 'row', gap: s.sm },
  stat: { flex: 1, alignItems: 'center', paddingVertical: s.md, gap: 2 },
  statValue: { fontSize: 18, fontWeight: '800', color: c.primary },
  statLabel: { fontSize: 11, color: c.muted },
  list: { paddingVertical: s.xs, paddingHorizontal: s.lg, gap: 0 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: s.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
    gap: s.md,
  },
  rowLabel: { fontSize: 14, color: c.ink },
  rowValue: { fontSize: 12, color: c.muted, flexShrink: 1 },
  chevron: { fontSize: 18, color: c.muted },
  footer: { fontSize: 11, color: c.muted, textAlign: 'center', paddingVertical: s.md },
})
