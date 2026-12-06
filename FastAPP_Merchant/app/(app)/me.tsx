import { useRouter } from 'expo-router'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Icon, type IconName } from '@/components/ui/Icon'
import { Screen } from '@/components/ui/Screen'
import { useAuth } from '@/auth/AuthProvider'
import { api } from '@/api'
import { getApiBase } from '@/lib/storage'
import { useQuery } from '@/hooks/useQuery'
import { ACCENT_LIST } from '@/theme/accent'
import { useAccent, useTheme } from '@/theme/ThemeProvider'
import { c, s } from '@/theme/tokens'

export default function Me() {
  const router = useRouter()
  const { user, logout } = useAuth()
  const orders = useQuery('orders:all', () => api.adminOrders({}))
  const a = useAccent()
  const { accentKey, setAccent } = useTheme()

  const list = orders.data ?? []
  const counts = {
    total: list.length,
    todo: list.filter((o) => o.status !== 'delivered' && o.status !== 'cancelled').length,
    done: list.filter((o) => o.status === 'delivered').length,
  }

  return (
    <Screen>
      <Card style={styles.user}>
        <View style={[styles.avatar, { backgroundColor: a.primarySoft }]}>
          <Text style={[styles.avatarText, { color: a.primary }]}>{(user?.nickname ?? '商').slice(0, 1)}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{user?.nickname ?? '未登录'}</Text>
          <Text style={styles.meta}>
            {user?.role === 'admin' ? '管理员' : '摄影师'} · {user?.phone ?? ''}
          </Text>
        </View>
      </Card>

      <View style={styles.stats}>
        <Stat label="订单总数" value={counts.total} color={a.primary} />
        <Stat label="待处理" value={counts.todo} color={a.primary} />
        <Stat label="已交付" value={counts.done} color={a.primary} />
      </View>

      {/* 外观：四套强调色，点一下立刻生效并写回本地 */}
      <Card style={styles.list}>
        <Text style={styles.cardTitle}>外观</Text>
        <Text style={styles.cardHint}>强调色会立刻应用到按钮、角标和底部导航，下次打开还记得。</Text>
        <View style={styles.swatches}>
          {ACCENT_LIST.map((item) => {
            const active = item.key === accentKey
            return (
              <Pressable
                key={item.key}
                onPress={() => setAccent(item.key)}
                style={[
                  styles.swatchWrap,
                  active && { borderColor: a.primary, backgroundColor: a.primarySoft },
                ]}
                accessibilityRole="button"
                accessibilityLabel={`主题色 ${item.name}`}
                accessibilityState={{ selected: active }}
              >
                <View style={[styles.swatch, { backgroundColor: item.primary }]}>
                  {active ? <Check color={item.primaryInk} /> : null}
                </View>
                <Text style={[styles.swatchName, active && { color: a.primary }]}>{item.name}</Text>
                <Text style={styles.swatchHint} numberOfLines={1}>
                  {item.hint}
                </Text>
              </Pressable>
            )
          })}
        </View>
      </Card>

      <Card style={styles.list}>
        <Row label="券码核销" icon="camera" onPress={() => router.push('/coupons')} />
        <Row label="全部订单" icon="orders" onPress={() => router.push('/(app)/orders')} />
        <Row label="排期管理" icon="schedule" onPress={() => router.push('/(app)/schedule')} />
      </Card>

      <Card style={styles.list}>
        <Row
          label="测试后端连接"
          icon="arrow"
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

/** 选中打勾：用两条旋转的细条画，不依赖字体/emoji */
function Check({ color }: { color: string }) {
  return (
    <View style={checkStyles.box}>
      <View style={[checkStyles.short, { backgroundColor: color, transform: [{ rotate: '45deg' }] }]} />
      <View style={[checkStyles.long, { backgroundColor: color, transform: [{ rotate: '-45deg' }] }]} />
    </View>
  )
}

const checkStyles = StyleSheet.create({
  box: { width: 18, height: 18 },
  short: { position: 'absolute', left: 1, top: 8, width: 7, height: 2, borderRadius: 1 },
  long: { position: 'absolute', left: 5, top: 8, width: 12, height: 2, borderRadius: 1 },
})

function Stat({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <Card style={styles.stat}>
      <Text style={[styles.statValue, { color }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </Card>
  )
}

function Row({ label, icon, onPress }: { label: string; icon?: IconName; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.row}>
      <View style={styles.rowLeft}>
        {icon ? <Icon name={icon} size={18} color={c.ink2} /> : null}
        <Text style={styles.rowLabel}>{label}</Text>
      </View>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  user: { flexDirection: 'row', alignItems: 'center', gap: s.md },
  avatar: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 18, fontWeight: '700' },
  name: { fontSize: 16, fontWeight: '700', color: c.ink },
  meta: { fontSize: 12, color: c.muted, marginTop: 2 },
  stats: { flexDirection: 'row', gap: s.sm },
  stat: { flex: 1, alignItems: 'center', paddingVertical: s.md, gap: 2 },
  statValue: { fontSize: 18, fontWeight: '800' },
  statLabel: { fontSize: 11, color: c.muted },
  list: { paddingVertical: s.xs, paddingHorizontal: s.lg, gap: 0 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: c.ink, paddingTop: s.md },
  cardHint: { fontSize: 12, color: c.muted, paddingTop: 4, paddingBottom: s.sm, lineHeight: 17 },
  swatches: { flexDirection: 'row', gap: s.sm, paddingBottom: s.md },
  swatchWrap: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    paddingVertical: s.sm,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  swatch: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  swatchName: { fontSize: 12, color: c.ink2, fontWeight: '600' },
  swatchHint: { fontSize: 9, color: c.muted, textAlign: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: s.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
    gap: s.md,
  },
  rowLeft: { flexDirection: 'row', alignItems: 'center', gap: s.sm, flexShrink: 1 },
  rowLabel: { fontSize: 14, color: c.ink },
  rowValue: { fontSize: 12, color: c.muted, flexShrink: 1 },
  chevron: { fontSize: 18, color: c.muted },
  footer: { fontSize: 11, color: c.muted, textAlign: 'center', paddingVertical: s.md },
})
