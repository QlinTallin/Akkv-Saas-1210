import { useState } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import type { CreateCouponInput } from '@/api/types'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { PageHeader, SectionTitle, Hint } from '@/components/ui/Section'
import { Segmented } from '@/components/ui/Segmented'
import { Screen } from '@/components/ui/Screen'
import { invalidate } from '@/hooks/useQuery'
import { todayStr } from '@/lib/format'
import { addDays } from '@/lib/format'
import { c, s } from '@/theme/tokens'

// TODO(backend): 券的 validFrom/validTo 已是 YYYY-MM-DD 字符串；新建券要求 admin 角色。
export default function CreateCouponScreen() {
  const router = useRouter()
  const [name, setName] = useState('')
  const [type, setType] = useState<'amount' | 'percent'>('amount')
  const [value, setValue] = useState('')
  const [minAmount, setMinAmount] = useState('')
  const [validFrom, setValidFrom] = useState(todayStr())
  const [validTo, setValidTo] = useState(addDays(todayStr(), 30))
  const [target, setTarget] = useState<'all' | 'zhengpian' | 'changzhao'>('all')
  const [stock, setStock] = useState('50')
  const [codeOnly, setCodeOnly] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    if (!name.trim()) return setError('请填券名称')
    const v = Number(value)
    if (!Number.isFinite(v) || v <= 0) return setError('面额/折扣请填正数')
    if (type === 'percent' && v > 99) return setError('折扣百分比需 ≤ 99')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(validFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(validTo)) {
      return setError('有效期请用 YYYY-MM-DD')
    }
    if (validTo < validFrom) return setError('结束日期不能早于开始日期')
    if (codeOnly && !code.trim()) return setError('专享码必填')
    setBusy(true)
    setError(null)
    try {
      const input: CreateCouponInput = {
        name: name.trim(),
        type,
        value: type === 'amount' ? Math.round(v * 100) : Math.round(v),
        minAmount: minAmount.trim() ? Math.round(Number(minAmount) * 100) : undefined,
        validFrom,
        validTo,
        targetType: target,
        stock: Number(stock) || 0,
        codeOnly,
        code: codeOnly ? code.trim().toUpperCase() : undefined,
      }
      await api.createCoupon(input)
      invalidate('admin:coupons')
      Alert.alert('已创建', '可在营销管理页生成券码或直接发放')
      router.back()
    } catch (e) {
      setError(e instanceof Error ? e.message : '创建失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen footer={<Button title="创建优惠券" variant="primary" size="lg" block loading={busy} onPress={submit} />}>
      <PageHeader icon="ticket" title="新建优惠券" subtitle="金额券 / 折扣券" />

      <SectionTitle title="基本信息" />
      <Card style={{ gap: s.md }}>
        <Field label="券名称" value={name} onChange={setName} required placeholder="例如：开业立减 50" />
        <Segmented
          value={type}
          onChange={setType}
          options={[
            { value: 'amount' as const, label: '金额券' },
            { value: 'percent' as const, label: '折扣券' },
          ]}
        />
        <Field
          label={type === 'amount' ? '立减金额（元）' : '折扣（%）'}
          value={value}
          onChange={setValue}
          keyboardType="numeric"
          required
          hint={type === 'amount' ? '例如 50 表示立减 50 元' : '例如 85 表示 85 折'}
        />
        <Field label="最低消费（元，可空）" value={minAmount} onChange={setMinAmount} keyboardType="numeric" />
        <Field label="库存（张）" value={stock} onChange={setStock} keyboardType="number-pad" />
      </Card>

      <SectionTitle title="有效期与适用范围" />
      <Card style={{ gap: s.md }}>
        <Field label="开始日期" value={validFrom} onChange={setValidFrom} placeholder="YYYY-MM-DD" />
        <Field label="结束日期" value={validTo} onChange={setValidTo} placeholder="YYYY-MM-DD" />
        <Segmented
          value={target}
          onChange={setTarget}
          options={[
            { value: 'all' as const, label: '全部套系' },
            { value: 'zhengpian' as const, label: '正片' },
            { value: 'changzhao' as const, label: '场照' },
          ]}
        />
      </Card>

      <SectionTitle title="券码" />
      <Card style={{ gap: s.md }}>
        <Segmented
          value={codeOnly ? 'code' : 'general'}
          onChange={(v) => setCodeOnly(v === 'code')}
          options={[
            { value: 'general' as const, label: '通用券' },
            { value: 'code' as const, label: '专享码券' },
          ]}
        />
        {codeOnly ? <Field label="券码" value={code} onChange={setCode} placeholder="例如 QZP-OPEN" hint="字母数字，1~24 位" /> : null}
      </Card>

      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Hint>只有管理员能新建券；摄影师可核销但看不到别的门店数据。</Hint>
    </Screen>
  )
}

const styles = StyleSheet.create({
  error: { fontSize: 12, color: c.danger },
})
