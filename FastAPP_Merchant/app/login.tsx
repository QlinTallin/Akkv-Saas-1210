import { useState } from 'react'
import { Alert, KeyboardAvoidingView, Platform, StyleSheet, Text, View } from 'react-native'
import { router } from 'expo-router'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Screen } from '@/components/ui/Screen'
import { api } from '@/api'
import { useAuth } from '@/auth/AuthProvider'
import { c, s } from '@/theme/tokens'
import { useAccent } from '@/theme/ThemeProvider'

/**
 * 工作室登录：手机号 + 验证码。
 *
 * 为什么只有这一种登录：商家端是内部工具，账号由店长在桌面端「员工与权限」里建。
 * 开发环境后端会把验证码固定成 1234 并在 sendPhoneCode 的返回里带 devCode，
 * 所以这里顺手把它填进输入框，省得每次去查日志。
 */
export default function Login() {
  const { login } = useAuth()
  const a = useAccent()
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)

  const validPhone = /^1\d{10}$/.test(phone)

  async function sendCode() {
    if (!validPhone) {
      Alert.alert('手机号不对', '请输入 11 位手机号')
      return
    }
    setBusy(true)
    try {
      const r = await api.sendPhoneCode(phone)
      setSent(true)
      if (r.devCode) {
        setCode(r.devCode)
        Alert.alert('已发送', `开发环境验证码：${r.devCode}（已自动填入）`)
      } else {
        Alert.alert('已发送', '验证码已发出，请注意短信')
      }
    } catch (error) {
      Alert.alert('发送失败', error instanceof Error ? error.message : '网络异常')
    } finally {
      setBusy(false)
    }
  }

  async function submit() {
    if (!validPhone) {
      Alert.alert('手机号不对', '请输入 11 位手机号')
      return
    }
    if (code.length < 4) {
      Alert.alert('验证码不完整', '请输入收到的验证码')
      return
    }
    setBusy(true)
    try {
      const me = await login(phone, code)
      if (me.role === 'customer') {
        Alert.alert('这个账号不是员工', '请用店长给你开的手机号登录')
        return
      }
      router.replace('/(app)/workbench')
    } catch (error) {
      Alert.alert('登录失败', error instanceof Error ? error.message : '手机号或验证码不对')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.wrap}
      >
        <View style={styles.brand}>
          <View style={[styles.mark, { backgroundColor: a.primary }]}>
            <Text style={[styles.markText, { color: a.primaryInk }]}>两</Text>
          </View>
          <Text style={styles.name}>两小只摄影</Text>
          <Text style={styles.sub}>工作室后台 · 商家端</Text>
        </View>

        <Card style={styles.box}>
          <Field
            label="手机号"
            value={phone}
            onChange={setPhone}
            placeholder="11 位手机号"
            keyboardType="number-pad"
            maxLength={11}
          />
          <Field
            label="验证码"
            value={code}
            onChange={setCode}
            placeholder="收到的 4 位验证码"
            keyboardType="number-pad"
            maxLength={6}
          />
          <View style={styles.actions}>
            <Button
              title={sent ? '重新发送' : '获取验证码'}
              variant="ghost"
              onPress={sendCode}
              loading={busy && !sent}
            />
            <Button title="登录" variant="primary" onPress={submit} loading={busy && sent} />
          </View>
        </Card>

        <Text style={styles.hint}>
          账号由店长在桌面端「员工与权限」里创建；忘了找谁开，就问店长。
        </Text>
      </KeyboardAvoidingView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  wrap: { flex: 1, justifyContent: 'center', padding: s.lg, gap: s.lg },
  brand: { alignItems: 'center', gap: s.xs },
  mark: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markText: { fontSize: 22, fontWeight: '700' },
  name: { fontSize: 18, fontWeight: '700', color: c.ink, marginTop: s.sm },
  sub: { fontSize: 12, color: c.muted },
  box: { gap: s.md },
  actions: { flexDirection: 'row', gap: s.sm, marginTop: s.xs },
  hint: { fontSize: 12, color: c.muted, textAlign: 'center', lineHeight: 18 },
})
