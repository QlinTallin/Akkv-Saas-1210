import { StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Icon } from '@/components/ui/Icon'
import { Hint, MissingApi, PageHeader, SectionTitle } from '@/components/ui/Section'
import { Screen } from '@/components/ui/Screen'
import { useAuth } from '@/auth/AuthProvider'
import { c, s } from '@/theme/tokens'

// TODO(backend): 需要「修改用户名」与「修改密码」接口。
// 后端 auth.ts 目前只有 phone-code / phone-login / wechat-login / guest / me / bind-phone，
// 没有任何 profile 更新或密码修改端点，先把页面画出来并禁用按钮。

export default function SecurityScreen() {
  const router = useRouter()
  const { user } = useAuth()

  return (
    <Screen>
      <PageHeader icon="key" title="账号安全" subtitle="用户名 · 密码 · 登录设备" />
      <Card style={{ gap: s.sm }}>
        <Text style={styles.label}>当前用户名</Text>
        <Text style={styles.value}>{user?.nickname ?? '—'}</Text>
        <Text style={styles.label}>登录手机号</Text>
        <Text style={styles.value}>{user?.phone ?? '—'}</Text>
      </Card>

      <SectionTitle title="修改用户名" />
      <MissingApi detail="PUT /api/auth/me（修改昵称）" />
      <Button title="保存新用户名" icon="check" block disabled onPress={() => undefined} />

      <SectionTitle title="修改密码" />
      <MissingApi detail="POST /api/auth/change-password（旧密码 + 新密码）" />
      <Button title="更新密码" icon="key" block disabled onPress={() => undefined} />

      <SectionTitle title="登录设备" />
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: s.sm }}>
          <Icon name="monitor" size={18} color={c.ink2} />
          <Text style={styles.value}>本机 · 已登录（SecureStore 保存 token）</Text>
        </View>
      </Card>

      <Hint>后端补齐账号接口后，把上面的按钮接上 api 即可；页面结构与原版一致。</Hint>
      <Button title="返回我的" icon="chevron-left" variant="ghost" block onPress={() => router.back()} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  label: { fontSize: 11, color: c.muted },
  value: { fontSize: 14, color: c.ink, fontWeight: '600' },
})
