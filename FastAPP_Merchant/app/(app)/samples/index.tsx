import { Image as ExpoImage } from 'expo-image'
import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import type { ContentPhoto } from '@/api/types'
import { useAuth } from '@/auth/AuthProvider'
import { PhotoEditSheet } from '@/components/biz/PhotoEditSheet'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { Hint, PageHeader } from '@/components/ui/Section'
import { Empty, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { useQuery } from '@/hooks/useQuery'
import { c, r, s } from '@/theme/tokens'

/**
 * 「客片精选」：两列网格，精选置顶。
 * 2026-12-06：点缩略图不再只是跳详情，而是直接弹编辑层（改名称 / 分类（店长）/ 精选 / 删除）；
 * 长按缩略图才进去看大图详情。摄影师账号也能进这个页面（路由层只要求 isStaff）。
 */
export default function SamplesScreen() {
  const router = useRouter()
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const q = useQuery('admin:content', () => api.adminContent())
  const [editing, setEditing] = useState<ContentPhoto | null>(null)

  const photos: ContentPhoto[] = [...(q.data?.photos ?? [])]
  photos.sort((x, y) => Number(y.featured ?? 0) - Number(x.featured ?? 0) || (x.sort ?? 0) - (y.sort ?? 0))

  return (
    <Screen onRefresh={q.reload} refreshing={q.loading}>
      <PageHeader
        icon="photos"
        title="客片精选"
        subtitle={`${photos.length} 张 · 精选置顶展示`}
        right={<Button title="上传" icon="upload" variant="primary" onPress={() => router.push('/(app)/samples/upload')} />}
      />
      {q.loading && !q.data ? <Loading /> : null}
      {photos.length ? <Hint>点缩略图改名称 / 精选 / 删除；长按看大图详情。</Hint> : null}
      {!q.loading && photos.length === 0 ? (
        <Empty title="还没有客片" description="上传后可在小程序首页展示" actionTitle="上传客片" onAction={() => router.push('/(app)/samples/upload')} />
      ) : (
        <View style={styles.grid}>
          {photos.map((p) => (
            <View key={p.id} style={styles.cell}>
              <Pressable
                onPress={() => setEditing(p)}
                onLongPress={() => router.push(`/(app)/samples/${p.id}`)}
                accessibilityRole="button"
                accessibilityLabel={`编辑客片 ${p.title || '未命名'}`}
              >
                <View style={styles.cover}>
                  <ExpoImage source={{ uri: p.url }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                  {p.featured ? (
                    <View style={styles.featuredBadge}>
                      <Text style={styles.featuredText}>精选</Text>
                    </View>
                  ) : null}
                  <View style={styles.editChip}>
                    <Icon name="edit" size={11} color={c.white} />
                    <Text style={styles.editChipText}>编辑</Text>
                  </View>
                </View>
              </Pressable>
              <Text numberOfLines={1} style={styles.cellTitle}>
                {p.title || '未命名'}
              </Text>
              {p.category ? (
                <Text numberOfLines={1} style={styles.cellCat}>
                  {p.category}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      )}
      <PhotoEditSheet
        photo={editing}
        isAdmin={isAdmin}
        onClose={() => setEditing(null)}
        onDone={() => {
          setEditing(null)
          q.reload()
        }}
      />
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
    position: 'absolute',
    top: 6,
    left: 6,
    backgroundColor: c.ink,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: r.sm,
  },
  featuredText: { fontSize: 10, color: c.white, fontWeight: '700' },
  editChip: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: r.sm,
    backgroundColor: 'rgba(17,21,29,0.62)',
  },
  editChipText: { fontSize: 10, color: c.white, fontWeight: '700' },
  cellTitle: { fontSize: 12, color: c.ink, fontWeight: '600' },
  cellCat: { fontSize: 10, color: c.muted },
})
