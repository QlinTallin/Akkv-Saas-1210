import * as ImagePicker from 'expo-image-picker'
import { Image as ExpoImage } from 'expo-image'
import { useState } from 'react'
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { api } from '@/api'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Icon } from '@/components/ui/Icon'
import { Hint, PageHeader, SectionTitle } from '@/components/ui/Section'
import { Screen } from '@/components/ui/Screen'
import { invalidate } from '@/hooks/useQuery'
import { c, r, s } from '@/theme/tokens'

interface Picked {
  uri: string
  name: string
}

export default function UploadSampleScreen() {
  const router = useRouter()
  const [picked, setPicked] = useState<Picked[]>([])
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')

  async function pick() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) return Alert.alert('没有相册权限', '去系统设置里允许')
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: 20,
      quality: 0.9,
    })
    if (res.canceled) return
    setPicked((prev) => [
      ...prev,
      ...res.assets.map((a, i) => ({ uri: a.uri, name: a.fileName ?? `客片-${prev.length + i + 1}.jpg` })),
    ])
  }

  async function submit() {
    if (!picked.length) return
    setBusy(true)
    try {
      for (let i = 0; i < picked.length; i += 1) {
        setProgress(`上传中 ${i + 1}/${picked.length}`)
        const url = await api.upload(picked[i].uri)
        await api.createPhoto({
          url,
          title: title.trim() || picked[i].name.replace(/\.\w+$/, ''),
          category: category.trim() || undefined,
        })
      }
      invalidate('admin:content')
      Alert.alert('上传完成', `已上传 ${picked.length} 张客片`)
      router.back()
    } catch (e) {
      Alert.alert('上传失败', e instanceof Error ? e.message : '请重试')
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  return (
    <Screen footer={<Button title={busy ? progress : `上传 ${picked.length} 张`} variant="primary" size="lg" block loading={busy} disabled={!picked.length} onPress={submit} />}>
      <PageHeader icon="upload" title="上传客片" subtitle="支持一次多选，标题与分类可选" />
      <SectionTitle title="已选图片" action={<Button title="从相册选择" icon="plus" size="md" onPress={pick} />} />
      {picked.length === 0 ? (
        <Card>
          <Text style={styles.hint}>还没有选图片。点右上角从相册选，一次最多 20 张。</Text>
        </Card>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          {picked.map((p, i) => (
            <View key={`${p.uri}-${i}`} style={styles.thumb}>
              <ExpoImage source={{ uri: p.uri }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
              <Pressable
                style={styles.remove}
                hitSlop={6}
                onPress={() => setPicked((prev) => prev.filter((_, idx) => idx !== i))}
              >
                <Icon name="close" size={12} color={c.white} />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      )}

      <SectionTitle title="信息" />
      <Card style={{ gap: s.md }}>
        <Field label="标题（留空用文件名）" value={title} onChange={setTitle} placeholder="例如：2026 春 · 二沙岛" />
        <Field label="分类" value={category} onChange={setCategory} placeholder="例如：正片 / 场照" />
      </Card>
      <Hint>图片先走 POST /api/upload，再写入客片库；上传成功后可回列表设为精选。</Hint>
    </Screen>
  )
}

const styles = StyleSheet.create({
  hint: { fontSize: 12, color: c.muted, lineHeight: 18 },
  row: { gap: s.sm, paddingVertical: s.sm },
  thumb: { width: 92, height: 92, borderRadius: r.md, overflow: 'hidden', backgroundColor: c.cardDeep },
  remove: {
    position: 'absolute', top: 4, right: 4,
    width: 18, height: 18, borderRadius: 9, backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center', justifyContent: 'center',
  },
})
