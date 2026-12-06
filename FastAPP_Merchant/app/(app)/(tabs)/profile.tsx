import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useAuth } from '@/auth/AuthProvider'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, Inset } from '@/components/ui/Card'
import { Icon, type IconName } from '@/components/ui/Icon'
import { Hint, InfoRow, PageHeader, SectionTitle } from '@/components/ui/Section'
import { Screen } from '@/components/ui/Screen'
import { ACCENT_LIST } from '@/theme/accent'
import { c, r, s } from '@/theme/tokens'
import { useTheme } from '@/theme/ThemeProvider'

const PHOTOGRAPHER_LABELS: Record<string, string> = { qinglin: '青麟', xiaqi: '夏七' }

export default function ProfileScreen() {
  const { user, logout, isStaff } = useAuth()
  const { accent, accentKey, setAccent } = useTheme()
  const router = useRouter()

  const isAdmin = user?.role === 'admin'
  const roleHint = isAdmin ? '管理员 · 可管理全部摄影师数据' : '摄影师账号 · 数据已按归属隔离'
  const displayName = user?.nickname || (user?.phone ? `用户${user.phone.slice(-4)}` : '未登录')

  return (
    <Screen>
      <PageHeader icon="me" title="我的" subtitle={isAdmin ? '管理员' : '摄影师'} />

      <Card style={{ alignItems: 'center', gap: s.sm }}>
        <View style={[styles.avatar, { backgroundColor: accent.primarySoft }]}>
          <Text style={[styles.avatarText, { color: accent.primary }]}>{displayName.slice(0, 1)}</Text>
        </View>
        <Text style={styles.name}>{displayName}</Text>
        <Text style={styles.role}>{roleHint}</Text>
        <Text style={styles.meta}>{user?.phone ? `手机号 ${user.phone}` : '未绑定手机号'}</Text>
        {user?.photographer ? (
          <Badge tone="primary" label={`归属摄影师 · ${PHOTOGRAPHER_LABELS[user.photographer] ?? user.photographer}`} />
        ) : (
          <Badge tone="muted" label="未绑定摄影师" />
        )}
        <Inset style={{ width: '100%' }}>
          <Text style={styles.meta}>
            头像与昵称由管理员在桌面端维护；手机号可在登录页更换账号。
          </Text>
        </Inset>
      </Card>

      <SectionTitle title="外观主题" action={<Text style={styles.sectionHint}>强调色即时生效</Text>} />
      <Card style={{ gap: s.md }}>
        <Hint>强调色会应用到按钮、角标与底部导航，下次打开还记得。</Hint>
        <View style={styles.swatchRow}>
          {ACCENT_LIST.map((item) => {
            const active = item.key === accentKey
            return (
              <Pressable
                key={item.key}
                onPress={() => setAccent(item.key)}
                style={[styles.swatch, active && { borderColor: item.primary }]}
              >
                <View style={[styles.dot, { backgroundColor: item.primary }]}>
                  {active ? <Icon name="check" size={14} color={c.white} /> : null}
                </View>
                <Text style={styles.swatchName}>{item.name}</Text>
              </Pressable>
            )
          })}
        </View>
      </Card>

      <SectionTitle title="账号与资料" />
      <Card style={styles.menuCard}>
        <InfoRow icon="hard-drive" label="我的设备" hint="公共设备库与我的器材" onPress={() => router.push('/(app)/profile/equipment')} />
        <InfoRow icon="key" label="账号安全" hint="修改用户名 / 修改密码" onPress={() => router.push('/(app)/profile/security')} />
        <InfoRow icon="mail" label="绑定邮箱" hint="通过邮件验证码绑定" onPress={() => router.push('/(app)/profile/email-bind')} />
        {isAdmin ? (
          <InfoRow
            icon="settings"
            label="邮件服务配置"
            hint="SMTP 发信与收件分发"
            onPress={() => router.push('/(app)/profile/mail-config')}
          />
        ) : null}
      </Card>

      <SectionTitle title="业务入口" />
      <Card style={styles.menuCard}>
        <InfoRow icon="ticket" label="优惠券" hint="发券 / 生成券码 / 核销都在营销管理" onPress={() => router.push('/(app)/(tabs)/marketing')} />
        <InfoRow icon="photos" label="客片精选" hint="上传、置顶与删除客片" onPress={() => router.push('/(app)/samples')} />
        <InfoRow icon="upload" label="订单交付" hint="试修图、成片与交付链接" onPress={() => router.push('/(app)/delivery')} />
        <InfoRow
          icon="map-pin"
          label="客户约定"
          hint="改地点锁定期 / 取件保存期，对所有订单生效"
          onPress={() => router.push('/(app)/profile/client-terms')}
        />
      </Card>

      {isStaff ? (
        <Button
          title="退出登录"
          icon="log-out"
          variant="danger"
          size="lg"
          block
          onPress={() =>
            Alert.alert('退出登录？', '下次进来需要重新获取验证码', [
              { text: '取消', style: 'cancel' },
              {
                text: '退出',
                style: 'destructive',
                onPress: async () => {
                  await logout()
                  router.replace('/')
                },
              },
            ])
          }
        />
      ) : null}

      <Text style={styles.version}>两小只摄影 · 商家端 v1.0.0</Text>
    </Screen>
  )
}

const styles = StyleSheet.create({
  avatar: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 28, fontWeight: '700' },
  name: { fontSize: 18, fontWeight: '700', color: c.ink },
  role: { fontSize: 12, color: c.ink2 },
  meta: { fontSize: 12, color: c.muted, lineHeight: 18 },
  sectionHint: { fontSize: 11, color: c.muted },
  swatchRow: { flexDirection: 'row', gap: s.sm },
  swatch: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
    paddingVertical: s.md,
    borderRadius: r.md,
    borderWidth: 1.5,
    borderColor: c.border,
    backgroundColor: c.card,
  },
  dot: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  swatchName: { fontSize: 11, color: c.ink2, fontWeight: '600' },
  menuCard: { padding: 0, overflow: 'hidden' },
  version: { fontSize: 11, color: c.muted, textAlign: 'center', paddingVertical: s.sm },
})
