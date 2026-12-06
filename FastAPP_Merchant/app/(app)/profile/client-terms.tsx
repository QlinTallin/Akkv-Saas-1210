import { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { api } from '@/api'
import { ApiError } from '@/api/http'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Hint, PageHeader, SectionTitle } from '@/components/ui/Section'
import { Screen } from '@/components/ui/Screen'
import { c, r, s } from '@/theme/tokens'

/**
 * 「客户约定」—— 两条影响全店的规则，存在 settings.policies：
 *
 *   locationLockDays   客户开拍前 N 天内不能再改拍摄地点；0 = 不额外限制（默认 5，0–60）
 *   downloadExpireDays 交付后客户可下载的时长，单位天（默认 7，7–730）
 *
 * 用户原话是「摄影个人去设置」，后端没有把这两项锁给店长，摄影师账号也能改。
 * 保存走 PUT /api/admin/settings，policies 在服务端是合并写，所以这里带上读到的整份
 * policies 再覆盖这两键，不会冲掉 notifyRetouch 之类的其它键。
 */

const DEFAULTS = { locationLockDays: '5', downloadExpireDays: '7' }

/** 只认纯数字字符串并做范围检查，返回 null 表示不合法 */
function parseDays(text: string, min: number, max: number): number | null {
  const t = text.trim()
  if (!/^-?\d+$/.test(t)) return null
  const n = Number(t)
  if (!Number.isSafeInteger(n) || n < min || n > max) return null
  return n
}

export default function ClientTermsScreen() {
  const [policies, setPolicies] = useState<Record<string, string>>({})
  const [lockText, setLockText] = useState(DEFAULTS.locationLockDays)
  const [expireText, setExpireText] = useState(DEFAULTS.downloadExpireDays)
  const [loadErr, setLoadErr] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState('')
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  function showToast(text: string) {
    setToast(text)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 2400)
  }

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current)
    }
  }, [])

  useEffect(() => {
    let alive = true
    void api
      .adminSettings()
      .then((res) => {
        if (!alive) return
        const raw = (res.policies ?? {}) as Record<string, unknown>
        const map: Record<string, string> = {}
        for (const [k, v] of Object.entries(raw)) map[k] = String(v)
        setPolicies(map)
        setLockText(map.locationLockDays ?? DEFAULTS.locationLockDays)
        setExpireText(map.downloadExpireDays ?? DEFAULTS.downloadExpireDays)
      })
      .catch((e) => {
        if (alive) setLoadErr(e instanceof ApiError ? e.message : '读不到工作室设置')
      })
    return () => {
      alive = false
    }
  }, [])

  const lockNum = parseDays(lockText, 0, 60)
  const expireNum = parseDays(expireText, 7, 730)

  async function save() {
    setErr('')
    if (lockNum === null) {
      setErr('改地点锁定期要填 0–60 的整数（0 = 不额外限制）')
      return
    }
    if (expireNum === null) {
      setErr('取件保存期要填 7–730 的整数（天）')
      return
    }
    setBusy(true)
    try {
      const merged: Record<string, string> = {
        ...policies,
        locationLockDays: String(lockNum),
        downloadExpireDays: String(expireNum),
      }
      await api.saveSettings({ policies: merged })
      setPolicies(merged)
      showToast('已保存，对所有订单生效')
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : '保存失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={styles.root}>
      <Screen>
        <PageHeader icon="map-pin" title="客户约定" subtitle="全店规则：这两项对所有订单生效" />

        {loadErr ? <Hint>{loadErr}</Hint> : null}

        <Card style={{ gap: s.md }}>
          <Field
            label="改地点锁定期（天）"
            value={lockText}
            onChange={setLockText}
            keyboardType="numeric"
            placeholder="5"
            hint="客户在开拍前 N 天内不能再改拍摄地点；0 = 只要还在「待拍摄」就能改，不额外限制。"
          />
          <Field
            label="取件保存期（天）"
            value={expireText}
            onChange={setExpireText}
            keyboardType="numeric"
            placeholder="7"
            hint="交付后客户可下载的时长，7–730 天；到期后由你决定续期或转冷存。"
          />
        </Card>

        <SectionTitle title="说明" />
        <Hint>两项都属于工作室规则，改动对所有订单生效；店长和摄影都能在这里改。</Hint>
        {err ? <Text style={styles.error}>{err}</Text> : null}

        <Button
          title={busy ? '保存中…' : '保存'}
          icon="check"
          variant="primary"
          size="lg"
          block
          loading={busy}
          disabled={busy}
          onPress={() => void save()}
        />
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
  error: { fontSize: 12, color: c.danger },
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
