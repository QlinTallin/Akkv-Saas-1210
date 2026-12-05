import { useState } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Empty, ErrorView, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { api } from '@/api'
import { useMutation, useQuery } from '@/hooks/useQuery'
import { yuan } from '@/lib/format'
import { c, s } from '@/theme/tokens'

/** 现场核销：客户报出 CDK，输入后立刻抵扣，钱当场收 */
export default function Coupons() {
  const [code, setCode] = useState('')
  const q = useQuery('coupons', () => api.coupons())

  const redeem = useMutation((c0: string) => api.redeemCoupon(c0), {
    invalidates: 'coupons',
    onSuccess: (coupon) => {
      setCode('')
      Alert.alert('核销成功', `${coupon.title}，可抵扣 ${yuan(coupon.value)}`)
    },
    onError: (m) => Alert.alert('核销失败', m),
  })

  const mine = q.data?.mine ?? []

  return (
    <Screen refreshing={q.loading} onRefresh={q.reload}>
      <Card style={styles.box}>
        <Text style={styles.title}>券码核销</Text>
        <Field
          label="券码 / CDK"
          value={code}
          onChange={(v) => setCode(v.toUpperCase().trim())}
          placeholder="例如 QZP-8888-8888"
          hint="输入后点核销，系统会立刻把券标为已使用"
        />
        <Button
          title="核销"
          variant="primary"
          size="lg"
          block
          loading={redeem.busy}
          disabled={code.length < 4}
          onPress={() => void redeem.run(code)}
        />
      </Card>

      <Text style={styles.h2}>券记录</Text>

      {q.loading && !q.data ? <Loading /> : null}
      {q.error ? <ErrorView message={q.error} onRetry={q.reload} /> : null}
      {!q.loading && !q.error && !mine.length ? <Empty title="还没有券记录" /> : null}

      {mine.map((coupon) => {
        const used = !!coupon.used
        return (
          <View key={coupon.id} style={[styles.coupon, used && styles.used]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.couponTitle}>{coupon.title}</Text>
              <Text style={styles.couponMeta}>
                {coupon.type === 'amount' ? `立减 ${yuan(coupon.value)}` : `${coupon.value / 10} 折`}
                {coupon.minAmount ? ` · 满 ${yuan(coupon.minAmount)} 可用` : ''}
              </Text>
            </View>
            <Badge tone={used ? 'muted' : 'success'} label={used ? '已使用' : '可用'} />
          </View>
        )
      })}
    </Screen>
  )
}

const styles = StyleSheet.create({
  box: { gap: s.md },
  title: { fontSize: 16, fontWeight: '700', color: c.ink },
  h2: { fontSize: 15, fontWeight: '700', color: c.ink, marginTop: s.sm },
  coupon: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s.md,
    backgroundColor: c.card,
    borderRadius: 14,
    padding: s.md,
  },
  used: { opacity: 0.55 },
  couponTitle: { fontSize: 14, fontWeight: '600', color: c.ink },
  couponMeta: { fontSize: 12, color: c.muted, marginTop: 2 },
})
