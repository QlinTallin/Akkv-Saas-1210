import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Redirect } from 'expo-router'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { SafeAreaView } from 'react-native-safe-area-context'
import { api } from '@/api'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Icon } from '@/components/ui/Icon'
import { c, r, s } from '@/theme/tokens'
import { useAccent } from '@/theme/ThemeProvider'

const LAST_PHONE_KEY = 'fastapp.lastPhone'

/**
 * 原版的启动页同时承担「登录表单」与「已登录直接进 Tab」两件事：
 * 不再有独立的 /login 路由，登录成功后 Redirect 到 /(app)/(tabs)/schedule。
 */
export default function Index() {
  const { ready, user, isStaff } = useAuth()
  const a = useAccent()

  if (!ready) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={a.primary} />
        <Text style={styles.centerText}>正在恢复登录状态…</Text>
      </View>
    )
  }

  if (user && !isStaff) return <NoPermission />
  if (user && isStaff) return <Redirect href="/(app)/(tabs)/schedule" />

  return <LoginForm />
}

function LoginForm() {
  const { login, loginWithPassword } = useAuth()
  const a = useAccent()
  /** false = 短信验证码登录（默认），true = 手机号 + 密码登录 */
  const [pwdMode, setPwdMode] = useState(false)
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [devCode, setDevCode] = useState<string | null>(null)
  const [agree, setAgree] = useState(true)
  const [sending, setSending] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [countdown, setCountdown] = useState(0)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    void (async () => {
      const last = await AsyncStorage.getItem(LAST_PHONE_KEY).catch(() => null)
      if (last) setPhone(last)
    })()
  }, [])

  useEffect(() => {
    return () => {
      if (timer.current) clearInterval(timer.current)
    }
  }, [])

  function startCountdown() {
    setCountdown(60)
    if (timer.current) clearInterval(timer.current)
    timer.current = setInterval(() => {
      setCountdown((n) => {
        if (n <= 1) {
          if (timer.current) clearInterval(timer.current)
          return 0
        }
        return n - 1
      })
    }, 1000)
  }

  async function onSendCode() {
    setError(null)
    if (!/^1[3-9]\d{9}$/.test(phone.trim())) {
      setError('请先填写正确的 11 位手机号')
      return
    }
    setSending(true)
    try {
      const res = await api.sendPhoneCode(phone.trim())
      setDevCode(res.devCode ?? null)
      if (res.devCode) setCode(res.devCode)
      startCountdown()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSending(false)
    }
  }

  async function onSubmit() {
    setError(null)
    if (!/^1[3-9]\d{9}$/.test(phone.trim())) {
      setError('请填写正确的 11 位手机号')
      return
    }
    if (pwdMode) {
      if (password.length < 6) {
        setError('请填写登录密码（至少 6 位）')
        return
      }
    } else if (!/^\d{4,6}$/.test(code.trim())) {
      setError('请填写收到的验证码')
      return
    }
    if (!agree) {
      setError('请先阅读并同意《用户协议》与《隐私政策》')
      return
    }
    setBusy(true)
    try {
      if (pwdMode) {
        await loginWithPassword(phone.trim(), password)
      } else {
        await login(phone.trim(), code.trim())
      }
      await AsyncStorage.setItem(LAST_PHONE_KEY, phone.trim()).catch(() => undefined)
      // 登录成功由上层 Redirect 跳走
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.brand}>
          <View style={[styles.brandIcon, { borderColor: a.primarySoft }]}>
            <Icon name="camera" size={30} color={a.primary} />
          </View>
          <Text style={styles.brandTitle}>摄影师商家助手</Text>
          <Text style={styles.brandSub}>登录您的商家账号</Text>
        </View>

        <Card>
          <View style={{ gap: s.md }}>
            <Field
              label="手机号"
              value={phone}
              onChange={setPhone}
              placeholder="请输入手机号"
              keyboardType="phone-pad"
              maxLength={11}
              required
            />
            <Pressable
              onPress={() => {
                setPwdMode((v) => !v)
                setError(null)
              }}
              accessibilityRole="button"
            >
              <Text style={[styles.modeToggle, { color: a.primary }]}>
                {pwdMode ? '改用短信验证码登录' : '用密码登录'}
              </Text>
            </Pressable>
            {pwdMode ? (
              <Field
                label="登录密码"
                value={password}
                onChange={setPassword}
                placeholder="请输入登录密码"
                secure
                maxLength={32}
                required
              />
            ) : (
              <View style={{ gap: s.sm }}>
                <Field
                  label="验证码"
                  value={code}
                  onChange={setCode}
                  placeholder="请输入短信验证码"
                  keyboardType="number-pad"
                  maxLength={6}
                  required
                />
                <Pressable
                  onPress={onSendCode}
                  disabled={sending || countdown > 0}
                  style={styles.codeBtnWrap}
                  accessibilityRole="button"
                >
                  <Text
                    style={[
                      styles.codeBtn,
                      { color: sending || countdown > 0 ? c.muted : a.primary },
                    ]}
                  >
                    {sending ? '发送中…' : countdown > 0 ? `${countdown}s 后重新获取` : '获取验证码'}
                  </Text>
                </Pressable>
              </View>
            )}
          </View>

          {devCode && !pwdMode ? <Text style={styles.devCode}>测试环境验证码：{devCode}</Text> : null}

          <Pressable onPress={() => setAgree((v) => !v)} style={styles.agreeRow} accessibilityRole="checkbox">
            <View style={[styles.checkbox, agree && { backgroundColor: a.primary, borderColor: a.primary }]}>
              {agree ? <Icon name="check" size={12} color={c.white} /> : null}
            </View>
            <Text style={styles.agreeText}>
              我已阅读并同意
              <Text
                style={{ color: a.primary }}
                onPress={() =>
                  Alert.alert('用户协议', '协议文本由运营在官网/小程序内提供，商家端登录即表示已知悉服务条款。')
                }
              >
                《用户协议》
              </Text>
              与
              <Text
                style={{ color: a.primary }}
                onPress={() => Alert.alert('隐私政策', '商家端仅采集登录手机号与拍摄业务数据，用于内部排期与交付。')}
              >
                《隐私政策》
              </Text>
            </Text>
          </Pressable>

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <Button
            title={busy ? '登录中…' : '登录'}
            onPress={onSubmit}
            loading={busy}
            disabled={busy}
            block
            size="lg"
          />
        </Card>

        <Text style={styles.footer}>
          商家后台账号由管理员统一开通（管理员或绑定摄影师的账号），暂不开放自助注册
        </Text>
      </ScrollView>
    </SafeAreaView>
  )
}

function NoPermission() {
  const { logout } = useAuth()
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={[styles.center, { padding: s.xl }]}>
        <Icon name="alert-circle" size={40} color={c.warning} />
        <Text style={styles.noPermTitle}>无权限访问商家后台</Text>
        <Text style={styles.noPermText}>该账号未绑定摄影师身份，仅管理员与摄影师账号可登录商家后台</Text>
        <Button title="退出并更换账号" variant="default" onPress={() => void logout()} />
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  scroll: { padding: s.lg, gap: s.lg, paddingBottom: s.xxl },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: s.md, backgroundColor: c.bg },
  centerText: { fontSize: 12, color: c.muted },
  brand: { alignItems: 'center', gap: s.sm, marginTop: s.xxl, marginBottom: s.sm },
  brandIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.card,
    marginBottom: s.sm,
  },
  brandTitle: { fontSize: 24, fontWeight: '700', color: c.ink },
  brandSub: { fontSize: 13, color: c.muted },
  codeBtnWrap: { alignSelf: 'flex-end' },
  codeBtn: { fontSize: 13, fontWeight: '600' },
  modeToggle: { fontSize: 13, fontWeight: '600', textAlign: 'right' },
  devCode: { fontSize: 12, color: c.success, marginTop: s.sm },
  agreeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: s.sm, marginTop: s.md },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: r.sm,
    borderWidth: 1,
    borderColor: c.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  agreeText: { flex: 1, fontSize: 12, color: c.ink2, lineHeight: 18 },
  error: { fontSize: 12, color: c.danger, marginTop: s.sm },
  footer: { fontSize: 12, color: c.muted, textAlign: 'center', lineHeight: 18, marginTop: s.md },
  noPermTitle: { fontSize: 18, fontWeight: '700', color: c.ink },
  noPermText: { fontSize: 13, color: c.muted, textAlign: 'center', lineHeight: 20, marginBottom: s.md },
})
