import { Image as ExpoImage } from 'expo-image'
import { useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { api } from '@/api'
import type { ContentPhoto } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { PhotoEditSheet } from '@/components/biz/PhotoEditSheet'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Icon } from '@/components/ui/Icon'
import { SectionTitle } from '@/components/ui/Section'
import { ErrorView, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { invalidate, useQuery } from '@/hooks/useQuery'
import { c, s } from '@/theme/tokens'

export default function SampleDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const q = useQuery('admin:content', () => api.adminContent())
  const [editing, setEditing] = useState<ContentPhoto | null>(null)
  const photo = (q.data?.photos ?? []).find((p) => p.id === String(id))

  if (q.loading && !q.data) return <Screen><Loading /></Screen>
  if (!photo) return <Screen><ErrorView message="客片不存在或已删除" onRetry={q.reload} /></Screen>

  async function toggleFeatured() {
    try {
      await api.updateContentPhoto(photo!.id, { featured: !photo!.featured })
      invalidate('admin:content')
      await q.reload()
    } catch (e) {
      Alert.alert('操作没成功', e instanceof Error ? e.message : '请重试')
    }
  }

  return (
    <Screen>
      <View style={styles.headerRow}>
        <Pressable onPress={() => router.back()} hitSlop={10} style={styles.back}>
          <Icon name="chevron-left" size={20} color={c.ink} />
        </Pressable>
        <Text style={styles.title} numberOfLines={1}>{photo.title || '客片详情'}</Text>
        {photo.featured ? <Badge tone="primary" label="精选" /> : null}
      </View>
      <ExpoImage source={{ uri: photo.url }} style={styles.image} contentFit="contain" />
      <Card style={{ gap: s.sm }}>
        <Text style={styles.sub}>分类：{photo.category || '未分类（分类仅店长可改）'}</Text>
        <Text style={styles.sub}>排序：{photo.sort ?? 0}</Text>
        <Button title={photo.featured ? '取消精选' : '设为精选'} icon="star" variant="primary" block onPress={toggleFeatured} />
        <Button title="编辑名称 / 分类 / 精选" icon="edit" block onPress={() => setEditing(photo)} />
      </Card>
      <SectionTitle title="操作" />
      <Button
        title="删除这张客片"
        icon="trash"
        variant="danger"
        block
        onPress={() =>
          Alert.alert('删除？', '小程序里也会消失', [
            { text: '取消', style: 'cancel' },
            {
              text: '删除',
              style: 'destructive',
              onPress: async () => {
                try {
                  await api.deletePhoto(photo.id)
                  invalidate('admin:content')
                  router.back()
                } catch (e) {
                  Alert.alert('删除失败', e instanceof Error ? e.message : '请重试')
                }
              },
            },
          ])
        }
      />
      <PhotoEditSheet
        photo={editing}
        isAdmin={isAdmin}
        onClose={() => setEditing(null)}
        onDone={() => {
          setEditing(null)
          void q.reload()
        }}
      />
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
  title: { fontSize: 17, fontWeight: '700', color: c.ink, flex: 1 },
  image: { width: '100%', height: 320, borderRadius: 14, backgroundColor: c.cardDeep },
  sub: { fontSize: 12, color: c.muted },
})
