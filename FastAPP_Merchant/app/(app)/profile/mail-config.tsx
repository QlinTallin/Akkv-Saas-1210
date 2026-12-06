import { StyleSheet, Text } from 'react-native'
import { useRouter } from 'expo-router'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Hint, MissingApi, PageHeader, SectionTitle } from '@/components/ui/Section'
import { Screen } from '@/components/ui/Screen'
import { c } from '@/theme/tokens'

// TODO(backend): 需要「邮件服务配置 (SMTP)」接口：GET/PUT /api/admin/mail-config。
// 后端目前只有 /api/admin/settings（businessHours/payment/policies），没有 SMTP 字段。

export default function MailConfigScreen() {
  const router = useRouter()

  return (
    <Screen>
      <PageHeader icon="settings" title="邮件服务配置" subtitle="SMTP 发信与收件分发" />
      <Card style={{ gap: 6 }}>
        <Text style={styles.label}>发信服务器</Text>
        <Text style={styles.value}>未配置</Text>
        <Text style={styles.label}>发信账号</Text>
        <Text style={styles.value}>未配置</Text>
        <Text style={styles.label}>收件分发</Text>
        <Text style={styles.value}>关闭</Text>
      </Card>

      <SectionTitle title="配置项" />
      <MissingApi detail="GET/PUT /api/admin/mail-config（host/port/user/pass/from/to）" />
      <Hint>原版这里能填 SMTP 主机、端口、账号、密码、发件人与收件人；后端补齐后按同样字段填表。</Hint>
      <Button title="保存配置" icon="check" block disabled onPress={() => undefined} />
      <Button title="发送测试邮件" icon="mail" block disabled onPress={() => undefined} />
      <Button title="返回我的" icon="chevron-left" variant="ghost" block onPress={() => router.back()} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  label: { fontSize: 11, color: c.muted },
  value: { fontSize: 14, color: c.ink, fontWeight: '600' },
})
