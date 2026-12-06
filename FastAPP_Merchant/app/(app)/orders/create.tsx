import { useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import type { Photographer, ServiceType } from '@/api/types'
import type { OrderStatus } from '@/lib/order-status'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Icon } from '@/components/ui/Icon'
import { Hint, PageHeader, SectionTitle } from '@/components/ui/Section'
import { Segmented } from '@/components/ui/Segmented'
import { Screen } from '@/components/ui/Screen'
import { todayStr } from '@/lib/format'
import { c, s } from '@/theme/tokens'

const PLACEHOLDER_STATUS: Array<{ value: Exclude<OrderStatus, 'cancelled'>; label: string }> = [
  { value: 'pending_deposit', label: '待付定金' },
  { value: 'waiting_shoot', label: '待拍摄' },
  { value: 'copying', label: '拷贝中' },
  { value: 'retouch_review', label: '试修中' },
  { value: 'delivered', label: '已交付' },
]

export default function CreateOrderScreen() {
  const router = useRouter()
  const { user } = useAuth()
  const [photographer, setPhotographer] = useState<Photographer>(user?.photographer ?? 'qinglin')
  const [serviceType, setServiceType] = useState<ServiceType>('zhengpian')
  const [date, setDate] = useState(todayStr())
  const [slotStart, setSlotStart] = useState('10:00')
  const [guestCount, setGuestCount] = useState('2')
  const [contactName, setContactName] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [locationType, setLocationType] = useState<'outdoor' | 'comic'>('outdoor')
  const [locationDetail, setLocationDetail] = useState('')
  const [note, setNote] = useState('')
  const [status, setStatus] = useState<Exclude<OrderStatus, 'cancelled'>>('pending_deposit')
  const [paid, setPaid] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('日期请用 YYYY-MM-DD')
    if (!/^\d{2}:\d{2}$/.test(slotStart)) return setError('时间请用 HH:mm')
    if (!contactName.trim()) return setError('请填联系人')
    setBusy(true)
    setError(null)
    try {
      const res = await api.createOrder({
        photographer,
        date,
        slotStart,
        serviceType,
        guestCount: Number(guestCount) || 1,
        contactName: contactName.trim(),
        contactPhone: contactPhone.trim() || undefined,
        locationType: locationType === 'comic' ? 'comic_con' : 'outdoor',
        locationDetail: locationDetail.trim() || undefined,
        note: note.trim() || undefined,
        status,
        paidAmount: paid.trim() ? Math.round(Number(paid) * 100) : 0,
      })
      Alert.alert('已建单', '档期已占住，客户在小程序就约不进这个时段了')
      router.replace(`/(app)/orders/${res.id}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : '建单失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen footer={<Button title="确认建单" variant="primary" size="lg" block loading={busy} onPress={submit} />}>
      <PageHeader
        icon="plus"
        title="补录订单"
        subtitle="电话单 / 到店单 / 历史单"
        right={
          <Pressable onPress={() => router.back()} hitSlop={8}>
            <Icon name="close" size={20} color={c.ink2} />
          </Pressable>
        }
      />

      <SectionTitle title="拍摄安排" />
      <Card style={{ gap: s.md }}>
        <Segmented
          value={photographer}
          onChange={setPhotographer}
          options={[
            { value: 'qinglin' as Photographer, label: '青麟' },
            { value: 'xiaqi' as Photographer, label: '夏七' },
          ]}
        />
        <Segmented
          value={serviceType}
          onChange={setServiceType}
          options={[
            { value: 'zhengpian' as ServiceType, label: '正片' },
            { value: 'changzhao' as ServiceType, label: '场照' },
          ]}
        />
        <Field label="拍摄日期" value={date} onChange={setDate} placeholder="YYYY-MM-DD" required />
        <Field label="开始时间" value={slotStart} onChange={setSlotStart} placeholder="HH:mm" required hint="结束时间按套系时长自动推算（正片 120 分钟 / 场照 30 分钟）" />
        <Field label="人数" value={guestCount} onChange={setGuestCount} keyboardType="number-pad" />
        <Field
          label="地点类型"
          value={locationType === 'comic' ? '漫展现场' : '外拍'}
          onChange={() => setLocationType(locationType === 'comic' ? 'outdoor' : 'comic')}
          editable={false}
          hint="点这里切换：外拍 / 漫展现场"
        />
        <Field label="具体地点" value={locationDetail} onChange={setLocationDetail} placeholder="例如：二沙岛公园 / 琶洲展馆" />
      </Card>

      <SectionTitle title="客户信息" />
      <Card style={{ gap: s.md }}>
        <Field label="联系人" value={contactName} onChange={setContactName} required />
        <Field label="手机号" value={contactPhone} onChange={setContactPhone} keyboardType="phone-pad" maxLength={11} hint="同一手机号的客户会自动归集订单" />
        <Field label="备注" value={note} onChange={setNote} multiline placeholder="例如：客户自带 2 套服装" />
      </Card>

      <SectionTitle title="补录状态与收款" />
      <Card style={{ gap: s.md }}>
        <Segmented scroll value={status} onChange={setStatus} options={PLACEHOLDER_STATUS} />
        <Field label="已收金额（元）" value={paid} onChange={setPaid} keyboardType="numeric" hint="如实填，别为了好看填满" />
      </Card>

      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Hint>建单会立即占用档期；若要改期请到订单详情里改签。</Hint>
    </Screen>
  )
}

const styles = StyleSheet.create({
  error: { fontSize: 12, color: c.danger },
})
