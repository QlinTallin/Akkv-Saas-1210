import { StyleSheet, Text } from 'react-native'
import { useRouter } from 'expo-router'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Hint, MissingApi, PageHeader, SectionTitle } from '@/components/ui/Section'
import { Screen } from '@/components/ui/Screen'
import { useAuth } from '@/auth/AuthProvider'
import { c } from '@/theme/tokens'

// TODO(backend): 需要「邮箱绑定」接口（发送验证码 + 校验 + 写入 users.email）。
// 后端目前没有 mail 相关路由，也没有 users.email 的更新端点。

export default function EmailBindScreen() {
  const router = useRouter()
  const { user } = useAuth()

  return (
    <Screen>
      <PageHeader icon="mail" title="绑定邮箱" subtitle="通过邮件验证码绑定" />
      <Card style={{ gap: 6 }}>
        <Text style={styles.label}>当前账号</Text>
        <Text style={styles.value}>{user?.phone ?? '—'}</Text>
        <Text style={styles.label}>绑定邮箱</Text>
        <Text style={styles.value}>未绑定</Text>
      </Card>

      <SectionTitle title="绑定流程" />
      <MissingApi detail="POST /api/auth/email-code + POST /api/auth/bind-email" />
      <Hint>原版流程：输入邮箱 → 收 6 位验证码 → 提交绑定；后端补齐后把 Field 与按钮接上即可。</Hint>
      <Button title="发送验证码" icon="mail" block disabled onPress={() => undefined} />
      <Button title="确认绑定" icon="check-circle" block disabled onPress={() => undefined} />
      <Button title="返回我的" icon="chevron-left" variant="ghost" block onPress={() => router.back()} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  label: { fontSize: 11, color: c.muted },
  value: { fontSize: 14, color: c.ink, fontWeight: '600' },
})
