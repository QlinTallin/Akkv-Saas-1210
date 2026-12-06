import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/Button'
import { Card, Inset } from '@/components/ui/Card'
import { Icon } from '@/components/ui/Icon'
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
  const displayName = user?.nickname || (user?.phone ? `用户${user.phone.slice(-4)}` : '未登录')
  const roleText = isAdmin ? '店长 · 管理全部摄影师' : '摄影师 · 数据按归属隔离'
  const ownerText = user?.photographer
    ? (PHOTOGRAPHER_LABELS[user.photographer] ?? user.photographer)
    : '未绑定'

  return (
    <Screen>
      <PageHeader icon="me" title="我的" subtitle={isAdmin ? '管理员' : '摄影师'} />

      {/* 2026-12-06：顶部卡片改横向——头像在左，右侧两列账号信息，整体更矮 */}
      <Card style={styles.profileCard}>
        <View style={[styles.avatar, { backgroundColor: accent.primarySoft }]}>
          <Text style={[styles.avatarText, { color: accent.primary }]}>{displayName.slice(0, 1)}</Text>
        </View>
        <View style={styles.profileInfo}>
          <Text style={styles.name} numberOfLines={1}>
            {displayName}
          </Text>
          <View style={styles.grid}>
            <View style={styles.gridCell}>
              <Text style={styles.kvLabel}>手机号</Text>
              <Text style={styles.kvValue} numberOfLines={1}>
                {user?.phone ?? '未绑定'}
              </Text>
            </View>
            <View style={styles.gridCell}>
              <Text style={styles.kvLabel}>角色</Text>
              <Text style={styles.kvValue} numberOfLines={1}>
                {roleText}
              </Text>
            </View>
            <View style={styles.gridCell}>
              <Text style={styles.kvLabel}>归属摄影师</Text>
              <Text style={styles.kvValue} numberOfLines={1}>
                {ownerText}
              </Text>
            </View>
            <View style={styles.gridCell}>
              <Text style={styles.kvLabel}>账号</Text>
              <Text style={styles.kvValue} numberOfLines={1}>
                {isAdmin ? '店长账号' : '员工账号'}
              </Text>
            </View>
          </View>
        </View>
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

      {/* 「优惠券」「客片精选」的入口只保留在底部 Tab 营销管理里，这里不再重复 */}
      <SectionTitle title="业务入口" />
      <Card style={styles.menuCard}>
        <InfoRow icon="upload" label="订单交付" hint="试修图、成片与交付链接" onPress={() => router.push('/(app)/delivery')} />
        <InfoRow
          icon="map-pin"
          label="客户约定"
          hint="改地点锁定期 / 取件保存期，对所有订单生效"
          onPress={() => router.push('/(app)/profile/client-terms')}
        />
      </Card>

      <Inset>
        <Text style={styles.meta}>头像与昵称由管理员在桌面端维护；手机号可在登录页更换账号。</Text>
      </Inset>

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
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: s.md },
  avatar: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 24, fontWeight: '700' },
  profileInfo: { flex: 1, minWidth: 0, gap: 6 },
  name: { fontSize: 17, fontWeight: '700', color: c.ink },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 4 },
  gridCell: { width: '50%', paddingRight: s.xs },
  kvLabel: { fontSize: 10, color: c.muted },
  kvValue: { fontSize: 12, color: c.ink2, fontWeight: '600' },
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
