import { useEffect, useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import type { ContentEquipment } from '@/api/types'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Icon } from '@/components/ui/Icon'
import { Hint, PageHeader, SectionTitle } from '@/components/ui/Section'
import { Segmented } from '@/components/ui/Segmented'
import { Sheet } from '@/components/ui/Sheet'
import { Empty, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { invalidate, useMutation, useQuery } from '@/hooks/useQuery'
import { dateLabel, todayStr } from '@/lib/format'
import { c, r, s } from '@/theme/tokens'

type Category = ContentEquipment['category']

const CAT_LABEL: Record<Category, string> = { body: '机身', lens: '镜头', light: '灯光', gear: '配件' }
const STATUS_LABEL: Record<string, string> = { in_use: '使用中', repairing: '维修中', sold: '已退役' }
const CATS: Array<{ value: Category; label: string }> = [
  { value: 'body', label: '机身' },
  { value: 'lens', label: '镜头' },
  { value: 'light', label: '灯光' },
  { value: 'gear', label: '配件' },
]

/** 原版 profile/equipment：公共设备库与我的器材；这里用 content.equipment 真数据 */
export default function EquipmentScreen() {
  const router = useRouter()
  const q = useQuery('admin:content', () => api.adminContent())
  const todayQ = useQuery('orders:today', () => api.adminOrders({ filter: 'today' }))
  const [cat, setCat] = useState<Category>('body')
  const [adding, setAdding] = useState(false)

  const items = (q.data?.equipment ?? []).filter((e) => e.category === cat)

  const remove = useMutation((e: ContentEquipment) => api.deleteEquipment(e.id), {
    invalidates: 'admin:content',
    onSuccess: () => q.reload(),
    onError: (m) => Alert.alert('删除失败', m),
  })
  const setStatus = useMutation(
    (e: ContentEquipment, status: 'in_use' | 'repairing' | 'sold') => api.updateEquipment(e.id, { status }),
    {
      invalidates: 'admin:content',
      onSuccess: () => q.reload(),
      onError: (m) => Alert.alert('操作没成功', m),
    },
  )

  return (
    <Screen onRefresh={q.reload} refreshing={q.loading}>
      <PageHeader
        icon="hard-drive"
        title="设备与资产"
        subtitle={q.data ? `设备库 ${q.data.equipment.length} 件` : '设备库'}
        right={<Button title="新增" icon="plus" variant="primary" onPress={() => setAdding(true)} />}
      />

      <SectionTitle title="今日器材核对" action={<Text style={styles.sub}>{dateLabel(todayStr())}</Text>} />
      {(todayQ.data ?? []).length === 0 ? (
        <Card><Text style={styles.sub}>今天没有拍摄，不需要核对器材。</Text></Card>
      ) : (
        (todayQ.data ?? []).map((o) => (
          <Pressable key={o.id} onPress={() => router.push(`/(app)/orders/${o.id}`)}>
            <View style={styles.row}>
              <Icon name="camera" size={18} color={c.ink2} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{o.contactName} · {o.packageName}</Text>
                <Text style={styles.sub}>点进去逐件勾选：已装包 / 已到场 / 缺失</Text>
              </View>
              <Icon name="chevron-right" size={18} color={c.muted} />
            </View>
          </Pressable>
        ))
      )}

      <SectionTitle title="设备库" />
      <Segmented value={cat} onChange={setCat} options={CATS} />
      {q.loading && !q.data ? <Loading /> : null}
      {!q.loading && items.length === 0 ? (
        <Empty title="这个分类还没有设备" actionTitle="新增设备" onAction={() => setAdding(true)} />
      ) : (
        items.map((e) => (
          <Card key={e.id} style={{ gap: s.sm }}>
            <View style={styles.rowBetween}>
              <Text style={styles.name}>{e.name}</Text>
              <Badge
                tone={e.status === 'repairing' ? 'warning' : e.status === 'sold' ? 'muted' : 'success'}
                label={STATUS_LABEL[e.status ?? 'in_use'] ?? e.status ?? '使用中'}
              />
            </View>
            <Text style={styles.sub}>{e.brand || '未填品牌'}</Text>
            <View style={{ flexDirection: 'row', gap: s.sm, flexWrap: 'wrap' }}>
              <Button
                title={e.status === 'in_use' ? '标记维修' : '恢复使用'}
                size="md"
                onPress={() => void setStatus.run(e, e.status === 'in_use' ? 'repairing' : 'in_use')}
              />
              <Button title="退役" size="md" onPress={() => void setStatus.run(e, 'sold')} />
              <Button
                title="删除"
                size="md"
                variant="danger"
                onPress={() =>
                  Alert.alert('删除这件设备？', '排期计划里的引用会保留历史', [
                    { text: '取消', style: 'cancel' },
                    { text: '删除', style: 'destructive', onPress: () => void remove.run(e) },
                  ])
                }
              />
            </View>
          </Card>
        ))
      )}

      <AddSheet open={adding} onClose={() => setAdding(false)} onDone={() => { setAdding(false); invalidate('admin:content'); void q.reload() }} defaultCat={cat} />
      <Hint>设备库与桌面端共用；订单计划里的核对状态在订单详情页。</Hint>
    </Screen>
  )
}

function AddSheet({
  open,
  onClose,
  onDone,
  defaultCat,
}: {
  open: boolean
  onClose: () => void
  onDone: () => void
  defaultCat: Category
}) {
  const [name, setName] = useState('')
  const [brand, setBrand] = useState('')
  const [cat, setCat] = useState<Category>(defaultCat)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setName('')
      setBrand('')
      setCat(defaultCat)
      setError(null)
    }
  }, [open, defaultCat])

  async function submit() {
    if (!name.trim()) return setError('请填设备名称')
    setBusy(true)
    setError(null)
    try {
      await api.createEquipment({ name: name.trim(), category: cat, brand: brand.trim() || undefined })
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open={open} title="新增设备" onClose={onClose} footer={<Button title="保存" variant="primary" size="lg" block loading={busy} onPress={submit} />}>
      <View style={{ gap: s.sm }}>
        <Field label="设备名称" value={name} onChange={setName} required placeholder="例如：Sony A7M4" />
        <Field label="品牌" value={brand} onChange={setBrand} placeholder="例如：Sony" />
        <Segmented value={cat} onChange={setCat} options={CATS} scroll />
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: s.md, padding: s.md, backgroundColor: c.card, borderRadius: r.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: s.sm },
  name: { fontSize: 14, fontWeight: '700', color: c.ink },
  sub: { fontSize: 12, color: c.muted, lineHeight: 18 },
  error: { fontSize: 12, color: c.danger },
})
