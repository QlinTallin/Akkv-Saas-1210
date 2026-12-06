import * as ImagePicker from 'expo-image-picker'
import { Image } from 'expo-image'
import { useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { Button } from '@/components/ui/Button'
import { Empty, ErrorView, Loading } from '@/components/ui/States'
import { Screen } from '@/components/ui/Screen'
import { api } from '@/api'
import { useMutation, useQuery } from '@/hooks/useQuery'
import { c, r, s } from '@/theme/tokens'

/**
 * 客片管理：上传时一次选多张，逐张上传后批量入库。
 * 删除要点两下（长按 → 确认），避免现场手滑。
 */
export default function Photos() {
  const q = useQuery('photos', () => api.photos())
  const [uploading, setUploading] = useState(false)

  const add = useMutation(
    (input: { url: string; title: string }) => api.createPhoto({ ...input, category: 'qinglin' }),
    { invalidates: 'photos', onError: (m) => Alert.alert('没存上', m) },
  )
  const del = useMutation((id: string) => api.deletePhoto(id), {
    invalidates: 'photos',
    onError: (m) => Alert.alert('删不掉', m),
  })

  async function upload() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) {
      Alert.alert('没有相册权限', '去系统设置里允许后重试')
      return
    }
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      quality: 0.85,
      selectionLimit: 9,
    })
    if (res.canceled) return

    setUploading(true)
    try {
      for (const asset of res.assets) {
        const url = await api.upload(asset.uri)
        await add.run({ url, title: asset.fileName ?? '新客片' })
      }
    } catch (e) {
      Alert.alert('上传失败', e instanceof Error ? e.message : '未知错误')
    } finally {
      setUploading(false)
      q.reload()
    }
  }

  function confirmDelete(id: string) {
    Alert.alert('删掉这张？', '删了之后客户就看不到了', [
      { text: '再想想', style: 'cancel' },
      { text: '删除', style: 'destructive', onPress: () => void del.run(id) },
    ])
  }

  const photos = q.data ?? []

  return (
    <Screen refreshing={q.loading} onRefresh={q.reload} footer={<Button title="上传客片" icon="upload" variant="primary" size="lg" block loading={uploading} onPress={() => void upload()} />}>
      {q.loading && !q.data ? <Loading /> : null}
      {q.error ? <ErrorView message={q.error} onRetry={q.reload} /> : null}
      {!q.loading && !q.error && !photos.length ? (
        <Empty title="还没有客片" description="挑几张能代表风格的，客户在画廊里会先看到它们。" />
      ) : null}

      <View style={styles.grid}>
        {photos.map((p) => (
          <Pressable key={p.id} style={styles.cell} onLongPress={() => confirmDelete(p.id)}>
            <Image source={{ uri: p.url }} style={styles.img} contentFit="cover" />
            <View style={styles.caption}>
              <Text numberOfLines={1} style={styles.title}>
                {p.title}
              </Text>
            </View>
          </Pressable>
        ))}
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: s.sm },
  cell: {
    width: '31.5%',
    aspectRatio: 0.78,
    borderRadius: r.md,
    overflow: 'hidden',
    backgroundColor: c.cardDeep,
  },
  img: { width: '100%', height: '100%' },
  caption: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 6, backgroundColor: 'rgba(17,21,29,0.45)' },
  title: { fontSize: 11, color: c.white },
})
