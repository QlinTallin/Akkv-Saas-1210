import * as ImagePicker from 'expo-image-picker'
import { Image as ExpoImage } from 'expo-image'
import { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { Button } from '@/components/ui/Button'
import { Sheet } from '@/components/ui/Sheet'
import { api } from '@/api'
import { uploadErrorText } from '@/lib/errors'
import { c, r, s } from '@/theme/tokens'

interface Props {
  open: boolean
  onClose: () => void
  onSubmit: (urls: string[]) => Promise<void>
}

/** 上传试修图：先传到 /api/upload 拿 URL，再把 URL 列表交给订单动作 */
export function RetouchSheet({ open, onClose, onSubmit }: Props) {
  const [urls, setUrls] = useState<string[]>([])
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function pick() {
    setError(null)
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) {
      setError('没有相册权限，去系统设置里允许即可')
      return
    }
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      quality: 0.85,
      selectionLimit: 20,
    })
    if (res.canceled) return
    setUploading(true)
    try {
      const uploaded: string[] = []
      for (const asset of res.assets) {
        uploaded.push(await api.upload(asset.uri))
      }
      setUrls((prev) => [...prev, ...uploaded])
    } catch (e) {
      // 试修图上传失败：显示后端 code + message（UPLOAD_TOO_LARGE / BAD_FILE_TYPE…）
      setError(uploadErrorText(e))
    } finally {
      setUploading(false)
    }
  }

  return (
    <Sheet
      open={open}
      title="上传试修图"
      onClose={onClose}
      footer={
        <Button
          title={urls.length ? `提交这 ${urls.length} 张` : '先选择图片'}
          variant="primary"
          size="lg"
          block
          loading={uploading}
          disabled={!urls.length}
          onPress={async () => {
            await onSubmit(urls)
            setUrls([])
          }}
        />
      }
    >
      <Button title="从相册选择" onPress={pick} variant="primary" block loading={uploading} />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {urls.length ? (
        <ScrollView horizontal contentContainerStyle={styles.row}>
          {urls.map((u) => (
            <View key={u} style={styles.thumb}>
              <ExpoImage source={{ uri: u }} style={styles.img} contentFit="cover" />
            </View>
          ))}
        </ScrollView>
      ) : (
        <Text style={styles.hint}>还没有选择图片。一次最多 20 张，客户会在小程序里看到。</Text>
      )}
    </Sheet>
  )
}

const styles = StyleSheet.create({
  row: { gap: s.sm, paddingVertical: s.sm },
  thumb: { width: 76, height: 76, borderRadius: r.sm, overflow: 'hidden', backgroundColor: c.cardDeep },
  img: { width: '100%', height: '100%' },
  hint: { fontSize: 12, color: c.muted, lineHeight: 18 },
  error: { fontSize: 12, color: c.danger },
})
