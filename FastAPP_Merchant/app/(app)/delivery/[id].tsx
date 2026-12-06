import * as ImagePicker from 'expo-image-picker'
import { useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { api } from '@/api'
import type { OrderFile } from '@/api/types'
import { StageBar } from '@/components/biz/StageBar'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, Inset } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Icon } from '@/components/ui/Icon'
import { Hint, SectionTitle } from '@/components/ui/Section'
import { ErrorView, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { invalidate, useQuery } from '@/hooks/useQuery'
import { uploadErrorText } from '@/lib/errors'
import { statusMeta } from '@/lib/order-status'
import { c, s } from '@/theme/tokens'

const KIND_LABEL: Record<string, string> = { final: '成片', retouch: '试修图', raw: '原片', preview: '预览', plan: '方案', other: '其他' }

// TODO(backend): 没有「提取码 + 有效期」字段（只有 download_url）；消息未读数也没有。
export default function DeliveryDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const q = useQuery(`order:${id}`, () => api.orderFull(String(id)), { ttl: 8_000 })
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  const full = q.data
  const order = full?.order

  if (q.loading && !full) return <Screen><Loading /></Screen>
  if (!full || !order) return <Screen><ErrorView message={q.error ?? '订单不存在'} onRetry={q.reload} /></Screen>

  async function pickFinal() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) return Alert.alert('没有相册权限', '去系统设置里允许')
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: 30,
      quality: 0.95,
    })
    if (res.canceled) return
    setBusy('upload')
    try {
      for (let i = 0; i < res.assets.length; i += 1) {
        const asset = res.assets[i]
        const u = await api.upload(asset.uri)
        await api.addOrderFile(order!.id, {
          kind: 'final',
          name: asset.fileName ?? `成片-${i + 1}.jpg`,
          url: u,
          size: asset.fileSize,
        })
      }
      invalidate('order:')
      await q.reload()
    } catch (e) {
      // 交付上传失败：把后端的 UPLOAD_TOO_LARGE / BAD_FILE_TYPE 之类 code 显示出来，
      // 不再只有一句笼统的「上传失败」
      Alert.alert('上传失败', uploadErrorText(e))
    } finally {
      setBusy(null)
    }
  }

  async function saveLink() {
    if (!url.trim()) return
    setBusy('link')
    try {
      await api.orderAction(order!.id, 'send_delivery', { downloadUrl: url.trim() })
      invalidate('order:')
      invalidate('orders')
      setUrl('')
      await q.reload()
    } catch (e) {
      Alert.alert('保存失败', e instanceof Error ? e.message : '请重试')
    } finally {
      setBusy(null)
    }
  }

  async function finalize() {
    setBusy('finalize')
    try {
      await api.finalizeOrder(order!.id)
      invalidate('order:')
      invalidate('orders')
      await q.reload()
      Alert.alert('已完单', '客户侧会看到成片链接')
    } catch (e) {
      Alert.alert('完单失败', e instanceof Error ? e.message : '先上传成片或填链接')
    } finally {
      setBusy(null)
    }
  }

  async function remove(file: OrderFile) {
    try {
      await api.deleteOrderFile(order!.id, file.id)
      invalidate('order:')
      await q.reload()
    } catch (e) {
      Alert.alert('删除失败', e instanceof Error ? e.message : '请重试')
    }
  }

  const finals = full.files.filter((f) => f.kind === 'final' || f.kind === 'retouch')

  return (
    <Screen onRefresh={q.reload} refreshing={q.loading}>
      <View style={styles.headerRow}>
        <Pressable onPress={() => router.back()} hitSlop={10} style={styles.back}>
          <Icon name="chevron-left" size={20} color={c.ink} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>交付 · {order.contactName}</Text>
          <Text style={styles.sub}>{order.orderNo}</Text>
        </View>
        <Badge tone="primary" label={statusMeta(order.status).label} />
      </View>

      <Card style={{ gap: s.md }}>
        <StageBar status={order.status} />
        <Button title="查看完整订单" icon="external" onPress={() => router.push(`/(app)/orders/${order.id}`)} />
      </Card>

      <SectionTitle title={`成片 / 试修（${finals.length}）`} />
      <Card style={{ gap: s.sm }}>
        <Button title="上传成片" icon="upload" variant="primary" block loading={busy === 'upload'} onPress={pickFinal} />
        {finals.length === 0 ? (
          <Text style={styles.sub}>还没有成片。上传后即可填链接并完单。</Text>
        ) : (
          finals.map((f) => (
            <View key={f.id} style={styles.fileRow}>
              <Icon name="link" size={16} color={c.muted} />
              <View style={{ flex: 1 }}>
                <Text style={styles.fileName} numberOfLines={1}>{f.name}</Text>
                <Text style={styles.sub}>{KIND_LABEL[f.kind] ?? f.kind} · {f.created_at.slice(0, 16).replace('T', ' ')}</Text>
              </View>
              <Pressable onPress={() => remove(f)} hitSlop={8}>
                <Icon name="trash" size={16} color={c.danger} />
              </Pressable>
            </View>
          ))
        )}
      </Card>

      <SectionTitle title="交付链接" />
      <Card style={{ gap: s.md }}>
        {order.downloadUrl ? (
          <Inset>
            <Text style={styles.sub}>当前链接（客户可见）</Text>
            <Text style={styles.link} numberOfLines={3}>{order.downloadUrl}</Text>
          </Inset>
        ) : null}
        <Field label="网盘链接" value={url} onChange={setUrl} placeholder="https://pan.baidu.com/s/..." hint="提取码请写进同一条消息里：后端目前只存一个链接字段，没有提取码/有效期" />
        <Button title="保存并通知客户" icon="message" block variant="primary" loading={busy === 'link'} onPress={saveLink} />
        <Hint>TODO(backend)：需要交付链接的提取码 + 有效期字段。</Hint>
      </Card>

      <SectionTitle title="完单" />
      <Card style={{ gap: s.sm }}>
        <Button
          title="确认完单（已交付）"
          icon="check-circle"
          size="lg"
          block
          variant="primary"
          disabled={order.status === 'delivered'}
          loading={busy === 'finalize'}
          onPress={finalize}
        />
        <Hint>完单要求至少 1 个成片文件或已填交付链接，否则后端返回 NO_DELIVERY_FILE。</Hint>
      </Card>
    </Screen>
  )
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: s.sm },
  back: {
    width: 36, height: 36, borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth, borderColor: c.border,
    alignItems: 'center', justifyContent: 'center', backgroundColor: c.card,
  },
  title: { fontSize: 17, fontWeight: '700', color: c.ink },
  sub: { fontSize: 12, color: c.muted, lineHeight: 18 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: s.sm, paddingVertical: 4 },
  fileName: { fontSize: 13, color: c.ink },
  link: { fontSize: 12, color: c.secondary, lineHeight: 18 },
})
