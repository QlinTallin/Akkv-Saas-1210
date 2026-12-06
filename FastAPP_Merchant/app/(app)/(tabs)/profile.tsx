import { useEffect, useRef, useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Icon } from '@/components/ui/Icon'
import { InfoRow, PageHeader, SectionTitle } from '@/components/ui/Section'
import { Screen } from '@/components/ui/Screen'
import { Sheet } from '@/components/ui/Sheet'
import { ACCENT_LIST } from '@/theme/accent'
import { c, r, s } from '@/theme/tokens'
import { useTheme } from '@/theme/ThemeProvider'

const PHOTOGRAPHER_LABELS: Record<string, string> = { qinglin: '青麟', xiaqi: '夏七' }

export default function ProfileScreen() {
  const { user, logout, isStaff, refresh } = useAuth()
  const { accent, accentKey, setAccent } = useTheme()
  const router = useRouter()

  // 改昵称 / 设置登录密码：就地弹 Sheet，保存后 toast（不跳页，少一次返回）
  const hasPassword = Boolean(user?.hasPassword)
  const [nickOpen, setNickOpen] = useState(false)
  const [nickDraft, setNickDraft] = useState('')
  const [nickErr, setNickErr] = useState('')
  const [nickBusy, setNickBusy] = useState(false)
  const [pwdOpen, setPwdOpen] = useState(false)
  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [pwdErr, setPwdErr] = useState('')
  const [pwdBusy, setPwdBusy] = useState(false)
  const [toast, setToast] = useState('')
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current)
    }
  }, [])

  function showToast(text: string) {
    setToast(text)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 2400)
  }

  function openNick() {
    setNickDraft(user?.nickname ?? '')
    setNickErr('')
    setNickOpen(true)
  }

  async function saveNick() {
    const nickname = nickDraft.trim()
    setNickErr('')
    if (nickname.length < 1 || nickname.length > 20) {
      setNickErr('昵称要 1–20 个字')
      return
    }
    setNickBusy(true)
    try {
      await api.updateProfile(nickname)
      await refresh()
      setNickOpen(false)
      showToast('昵称已保存')
    } catch (e) {
      setNickErr((e as Error).message)
    } finally {
      setNickBusy(false)
    }
  }

  function openPwd() {
    setOldPwd('')
    setNewPwd('')
    setConfirmPwd('')
    setPwdErr('')
    setPwdOpen(true)
  }

  async function savePwd() {
    setPwdErr('')
    if (hasPassword && !oldPwd) {
      setPwdErr('请先填写原密码')
      return
    }
    if (newPwd.length < 6 || newPwd.length > 32) {
      setPwdErr('新密码要 6–32 位')
      return
    }
    if (newPwd !== confirmPwd) {
      setPwdErr('两次输入的新密码不一致')
      return
    }
    setPwdBusy(true)
    try {
      // 第一次设置不用带 oldPassword；已设置过必须带，后端会校验
      await api.updatePassword({ oldPassword: hasPassword ? oldPwd : undefined, newPassword: newPwd })
      await refresh()
      setPwdOpen(false)
      showToast(hasPassword ? '登录密码已修改' : '登录密码已设置')
    } catch (e) {
      setPwdErr((e as Error).message)
    } finally {
      setPwdBusy(false)
    }
  }

  const isAdmin = user?.role === 'admin'
  const displayName = user?.nickname || (user?.phone ? `用户${user.phone.slice(-4)}` : '未登录')
  const roleText = isAdmin ? '店长 · 管理全部摄影师' : '摄影师 · 数据按归属隔离'
  const ownerText = user?.photographer
    ? (PHOTOGRAPHER_LABELS[user.photographer] ?? user.photographer)
    : '未绑定'

  return (
    <View style={styles.root}>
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
        {/* 设备库入口：工作台第三格已换成「当日订单」，设备统一从「我的 › 设备与资产」进 */}
        <InfoRow icon="hard-drive" label="设备与资产" hint="公共设备库与我的器材" onPress={() => router.push('/(app)/profile/equipment')} />
        <InfoRow icon="edit" label="修改昵称" hint={user?.nickname ?? '未设置'} onPress={openNick} />
        <InfoRow
          icon="key"
          label={hasPassword ? '修改登录密码' : '设置登录密码'}
          hint={hasPassword ? '已设置 · 可用手机号 + 密码登录' : '未设置 · 设置后可用密码登录'}
          onPress={openPwd}
        />
        <InfoRow
          icon="mail"
          label="我的收件邮箱"
          hint={user?.email ? `新订单通知发到 ${user.email}` : '未绑定 · 点这里填写，新订单会发邮件通知你'}
          onPress={() => router.push('/(app)/profile/email-bind')}
        />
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

      <Sheet
        open={nickOpen}
        title="修改昵称"
        onClose={() => setNickOpen(false)}
        footer={
          <Button
            title={nickBusy ? '保存中…' : '保存昵称'}
            onPress={() => void saveNick()}
            loading={nickBusy}
            disabled={nickBusy}
            block
            size="lg"
          />
        }
      >
        <Field
          label="昵称"
          value={nickDraft}
          onChange={setNickDraft}
          placeholder="1–20 个字"
          maxLength={20}
          error={nickErr}
          hint="显示在商家端「我的」和订单操作记录里"
        />
      </Sheet>

      <Sheet
        open={pwdOpen}
        title={hasPassword ? '修改登录密码' : '设置登录密码'}
        onClose={() => setPwdOpen(false)}
        footer={
          <Button
            title={pwdBusy ? '保存中…' : '保存密码'}
            onPress={() => void savePwd()}
            loading={pwdBusy}
            disabled={pwdBusy}
            block
            size="lg"
          />
        }
      >
        {hasPassword ? (
          <Field
            label="原密码"
            value={oldPwd}
            onChange={setOldPwd}
            placeholder="请输入当前登录密码"
            secure
            maxLength={32}
          />
        ) : null}
        <Field
          label="新密码"
          value={newPwd}
          onChange={setNewPwd}
          placeholder="6–32 位"
          secure
          maxLength={32}
          error={pwdErr}
        />
        <Field label="确认新密码" value={confirmPwd} onChange={setConfirmPwd} placeholder="再输入一次新密码" secure maxLength={32} />
        <Text style={styles.sectionHint}>
          {hasPassword
            ? '改完短信验证码登录仍然可用；登录页可切换「用密码登录」。'
            : '设置后可用手机号 + 密码登录，短信验证码登录仍然可用。'}
        </Text>
      </Sheet>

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
