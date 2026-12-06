import { useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import type { AdminCoupon } from '@/api/types'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, Inset } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Icon } from '@/components/ui/Icon'
import { Hint, Kpi, PageHeader, SectionTitle } from '@/components/ui/Section'
import { Empty, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { invalidate, useMutation, useQuery } from '@/hooks/useQuery'
import { yuan } from '@/lib/format'
import { c, r, s } from '@/theme/tokens'

/** 原版 coupons：券列表 + 券码核销；核销走客户出示的券码 */
export default function CouponsScreen() {
  const router = useRouter()
  const q = useQuery('admin:coupons', () => api.adminCoupons())
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)

  const toggle = useMutation((cp: AdminCoupon) => api.updateCoupon(cp.id, { active: !cp.active }), {
    invalidates: 'admin:coupons',
    onSuccess: () => q.reload(),
    onError: (m) => Alert.alert('操作没成功', m),
  })

  async function redeem() {
    const value = code.trim().toUpperCase()
    if (!value) return
    setBusy(true)
    try {
      const coupon = await api.redeemCoupon(value)
      Alert.alert('核销成功', `${coupon.title} · ${coupon.type === 'amount' ? `立减 ${yuan(coupon.value)}` : `${coupon.value}% 折扣`}`)
      setCode('')
      invalidate('admin:coupons')
      q.reload()
    } catch (e) {
      Alert.alert('核销失败', e instanceof Error ? e.message : '券码无效或已使用')
    } finally {
      setBusy(false)
    }
  }

  const list = q.data ?? []
  const claimed = list.reduce((n, cp) => n + cp.claimed, 0)
  const used = list.reduce((n, cp) => n + cp.used, 0)

  return (
    <Screen onRefresh={q.reload} refreshing={q.loading}>
      <PageHeader
        icon="ticket"
        title="券码核销"
        subtitle="客户出示券码，现场核销"
        right={<Button title="新建券" icon="plus" variant="primary" onPress={() => router.push('/(app)/coupons/create')} />}
      />

      <Card style={{ gap: s.md }}>
        <Field label="输入券码" value={code} onChange={setCode} placeholder="例如 QZP-8FK2Q9" hint="核销后不可撤销，请先确认客户已到店" />
        <Button title="核销这张券" icon="check-circle" variant="primary" block size="lg" loading={busy} disabled={!code.trim()} onPress={redeem} />
      </Card>

      <View style={{ flexDirection: 'row', gap: s.sm }}>
        <Kpi label="券种" value={`${list.length}`} />
        <Kpi label="已领取" value={`${claimed}`} />
        <Kpi label="已核销" value={`${used}`} tone={c.success} />
      </View>

      <SectionTitle title="全部优惠券" />
      {q.loading && !q.data ? <Loading /> : null}
      {!q.loading && list.length === 0 ? (
        <Empty title="还没有优惠券" actionTitle="新建优惠券" onAction={() => router.push('/(app)/coupons/create')} />
      ) : (
        list.map((cp) => (
          <Card key={cp.id} style={{ gap: s.sm }}>
            <View style={styles.rowBetween}>
              <Text style={styles.name}>{cp.name}</Text>
              <Badge
                tone={!cp.active ? 'muted' : cp.type === 'amount' ? 'primary' : 'secondary'}
                label={cp.type === 'amount' ? `立减 ${yuan(cp.value)}` : `${cp.value}% 折扣`}
              />
            </View>
            <Text style={styles.sub}>
              {cp.validFrom} ~ {cp.validTo} · 适用 {cp.targetType === 'all' ? '全部套系' : cp.targetType === 'zhengpian' ? '正片' : '场照'}
            </Text>
            <Inset>
              <View style={styles.rowBetween}>
                <Text style={styles.mono}>{cp.codeOnly ? `专享码 ${cp.code ?? ''}` : '通用券 · 无需券码'}</Text>
                <Text style={styles.sub}>库存 {cp.stock} · 已领 {cp.claimed} · 已用 {cp.used}</Text>
              </View>
            </Inset>
            <View style={{ flexDirection: 'row', gap: s.sm, flexWrap: 'wrap' }}>
              <Button title={cp.active ? '停用' : '启用'} size="md" onPress={() => void toggle.run(cp)} />
              <Button title="去营销页发码" size="md" onPress={() => router.push('/(app)/(tabs)/marketing')} />
              <Button title="查看详情" size="md" onPress={() => router.push('/(app)/(tabs)/marketing')} />
            </View>
          </Card>
        ))
      )}
      <Hint>券码生成、发放给客户、券种发布在「营销管理」页；这里只做现场核销。</Hint>
    </Screen>
  )
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: s.sm },
  name: { fontSize: 15, fontWeight: '700', color: c.ink, flexShrink: 1 },
  sub: { fontSize: 12, color: c.muted, lineHeight: 18 },
  mono: { fontSize: 12, color: c.ink2, fontVariant: ['tabular-nums'] },
})
