import { Image as ExpoImage } from 'expo-image'
import { useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import type { ContentPhoto } from '@/api/types'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { PageHeader } from '@/components/ui/Section'
import { Empty, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { invalidate, useMutation, useQuery } from '@/hooks/useQuery'
import { c, r, s } from '@/theme/tokens'

/** 原版「例图精选」：两列网格，精选置顶，可删 */
export default function SamplesScreen() {
  const router = useRouter()
  const q = useQuery('admin:content', () => api.adminContent())
  const [busyId, setBusyId] = useState<string | null>(null)

  const photos: ContentPhoto[] = [...(q.data?.photos ?? [])]
  photos.sort((x, y) => Number(y.featured ?? 0) - Number(x.featured ?? 0) || (x.sort ?? 0) - (y.sort ?? 0))

  const feature = useMutation((p: ContentPhoto) => api.updateContentPhoto(p.id, { featured: !p.featured }), {
    invalidates: 'admin:content',
    onSuccess: () => q.reload(),
    onError: (m) => Alert.alert('操作没成功', m),
  })
  const remove = useMutation((p: ContentPhoto) => api.deletePhoto(p.id), {
    invalidates: 'admin:content',
    onSuccess: () => q.reload(),
    onError: (m) => Alert.alert('删除失败', m),
  })

  return (
    <Screen onRefresh={q.reload} refreshing={q.loading}>
      <PageHeader
        icon="photos"
        title="客片精选"
        subtitle={`${photos.length} 张 · 精选置顶展示`}
        right={<Button title="上传" icon="upload" variant="primary" onPress={() => router.push('/(app)/samples/upload')} />}
      />
      {q.loading && !q.data ? <Loading /> : null}
      {!q.loading && photos.length === 0 ? (
        <Empty title="还没有客片" description="上传后可在小程序首页展示" actionTitle="上传客片" onAction={() => router.push('/(app)/samples/upload')} />
      ) : (
        <View style={styles.grid}>
          {photos.map((p) => (
            <View key={p.id} style={styles.cell}>
              <Pressable onPress={() => router.push(`/(app)/samples/${p.id}`)}>
                <View style={styles.cover}>
                  <ExpoImage source={{ uri: p.url }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                  {p.featured ? (
                    <View style={styles.featuredBadge}>
                      <Text style={styles.featuredText}>精选</Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>
              <Text numberOfLines={1} style={styles.cellTitle}>{p.title || '未命名'}</Text>
              <View style={{ flexDirection: 'row', gap: s.xs }}>
                <Pressable
                  style={styles.tinyBtn}
                  disabled={feature.busy}
                  onPress={async () => { setBusyId(p.id); await feature.run(p); setBusyId(null) }}
                >
                  <Text style={styles.tinyText}>{busyId === p.id ? '…' : p.featured ? '取消精选' : '设为精选'}</Text>
                </Pressable>
                <Pressable
                  style={styles.tinyBtn}
                  onPress={() =>
                    Alert.alert('删除这张客片？', '小程序里也会消失', [
                      { text: '取消', style: 'cancel' },
                      { text: '删除', style: 'destructive', onPress: () => void remove.run(p) },
                    ])
                  }
                >
                  <Text style={[styles.tinyText, { color: c.danger }]}>删除</Text>
                </Pressable>
              </View>
            </View>
          ))}
        </View>
      )}
      <View style={{ flexDirection: 'row', gap: s.sm, paddingTop: s.sm }}>
        <Button title="去下发券" icon="ticket" onPress={() => router.push('/(app)/(tabs)/marketing')} />
        <Button title="交付管理" icon="upload" onPress={() => router.push('/(app)/delivery')} />
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: s.md },
  cell: { width: '47.5%', gap: 4 },
  cover: { aspectRatio: 3 / 4, borderRadius: r.md, overflow: 'hidden', backgroundColor: c.cardDeep },
  featuredBadge: {
    position: 'absolute', top: 6, left: 6,
    backgroundColor: c.ink, paddingHorizontal: 6, paddingVertical: 2, borderRadius: r.sm,
  },
  featuredText: { fontSize: 10, color: c.white, fontWeight: '700' },
  cellTitle: { fontSize: 12, color: c.ink, fontWeight: '600' },
  tinyBtn: { paddingHorizontal: 6, paddingVertical: 3, borderRadius: r.sm, backgroundColor: c.cardDeep },
  tinyText: { fontSize: 11, color: c.ink2 },
})
