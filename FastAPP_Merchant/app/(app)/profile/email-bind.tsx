import { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import { ApiError } from '@/api/http'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Hint, PageHeader, SectionTitle } from '@/components/ui/Section'
import { Screen } from '@/components/ui/Screen'
import { useAuth } from '@/auth/AuthProvider'
import { c, r, s } from '@/theme/tokens'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/**
 * 「我的收件邮箱」
 *
 * 新订单的通知邮件会发到当前账号绑定的邮箱（后端按 users.photographer 找到这单的摄影师账号）。
 * 本人改走 PUT /api/me/email；店长也可以在桌面端「员工与权限」里帮摄影师设置。
 */
export default function EmailBindScreen() {
  const router = useRouter()
  const { user, refresh } = useAuth()
  const [text, setText] = useState(user?.email ?? '')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState('')
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  function showToast(text2: string) {
    setToast(text2)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 2400)
  }

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current)
    }
  }, [])

  // 登录态刷新后（例如刚从桌面端改过）把输入框重新对齐服务端值
  useEffect(() => {
    setText(user?.email ?? '')
  }, [user?.email])

  async function save() {
    const email = text.trim()
    setErr('')
    if (email && !EMAIL_RE.test(email)) {
      setErr('邮箱格式不对，检查一下 @ 和点号。')
      return
    }
    setBusy(true)
    try {
      await api.updateMyEmail(email)
      await refresh()
      showToast(email ? '收件邮箱已保存' : '已清空收件邮箱')
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : '保存失败，稍后再试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={styles.root}>
      <Screen>
        <PageHeader icon="mail" title="我的收件邮箱" subtitle="有新订单时，通知邮件发到这里" />

        <Card style={{ gap: 6 }}>
          <Text style={styles.label}>当前账号</Text>
          <Text style={styles.value}>{user?.phone ?? '—'}</Text>
          <Text style={styles.label}>当前收件邮箱</Text>
          <Text style={styles.value}>{user?.email ? user.email : '未绑定'}</Text>
        </Card>

        <SectionTitle title="填写收件邮箱" />
        <Field
          label="邮箱"
          value={text}
          onChange={(v) => {
            setText(v)
            setErr('')
          }}
          placeholder="name@example.com"
          error={err}
          hint="留空保存 = 清空邮箱（之后不再收到新订单邮件）。"
          maxLength={160}
        />
        <Button
          title="保存收件邮箱"
          icon="check"
          block
          size="lg"
          loading={busy}
          disabled={busy}
          onPress={() => void save()}
        />

        <Hint>
          邮件由店长在桌面端配置的工作室邮箱发出；收件人跟着「这单归哪位摄影师」走（店主账号的邮箱是兜底）。
          店主也可以在桌面端「员工与权限」里帮你设置。
        </Hint>

        <Button title="返回我的" icon="chevron-left" variant="ghost" block onPress={() => router.back()} />
      </Screen>

      {toast ? (
        <View style={styles.toast} pointerEvents="none">
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  label: { fontSize: 11, color: c.muted },
  value: { fontSize: 14, color: c.ink, fontWeight: '600' },
  toast: {
    position: 'absolute',
    left: s.xl,
    right: s.xl,
    bottom: 48,
    backgroundColor: 'rgba(31,36,48,0.92)',
    borderRadius: r.pill,
    paddingVertical: s.md,
    paddingHorizontal: s.lg,
    alignItems: 'center',
  },
  toastText: { color: c.white, fontSize: 13, fontWeight: '600' },
})
