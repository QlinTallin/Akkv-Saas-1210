import { useEffect, useState } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'
import { api } from '@/api'
import type { ContentPhoto } from '@/api/types'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { Sheet } from '@/components/ui/Sheet'
import { invalidate } from '@/hooks/useQuery'
import { c, s } from '@/theme/tokens'

/**
 * 客片编辑弹层（营销管理 › 例图精选、客片精选列表共用）。
 *
 * 字段名以后端 `FastAPP_Server/src/routes/adminContent.ts` 的 `PATCH /photos/:id`
 * 为准：title / category / featured / hero / sort，全部 camelCase，只提交改到的键。
 * `分类` 只有店长能改（后端整条写接口还要求 admin），摄影师这里置灰并注明原因。
 */
export function PhotoEditSheet({
  photo,
  isAdmin,
  onClose,
  onDone,
}: {
  photo: ContentPhoto | null
  isAdmin: boolean
  onClose: () => void
  onDone: () => void
}) {
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!photo) return
    setTitle(photo.title ?? '')
    setCategory(photo.category ?? '')
    setError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo])

  async function patch(body: Parameters<typeof api.updateContentPhoto>[1]) {
    if (!photo) return
    setBusy(true)
    setError(null)
    try {
      await api.updateContentPhoto(photo.id, body)
      invalidate('admin:content')
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={!!photo}
      title="编辑客片"
      onClose={onClose}
      footer={
        <View style={{ flexDirection: 'row', gap: s.sm }}>
          <Button
            title={photo?.featured ? '取消首页精选' : '设为首页精选'}
            loading={busy}
            style={{ flex: 1 }}
            onPress={() => void patch({ featured: !photo?.featured })}
          />
          <Button title="保存" variant="primary" size="lg" style={{ flex: 1 }} loading={busy} onPress={() => void patch(submitBody())} />
        </View>
      }
    >
      <View style={{ gap: s.sm }}>
        <Field
          label="客片名称"
          value={title}
          onChange={setTitle}
          placeholder="例如：单人正片 · 周亦然"
          maxLength={64}
          required
          hint="小程序客片墙上的标题，留空会显示「未命名」"
        />
        <Field
          label="分类"
          value={category}
          onChange={setCategory}
          placeholder={isAdmin ? '例如：单人 / 情侣 / 汉服' : '分类由店长设置'}
          editable={isAdmin}
          hint={isAdmin ? '分类会用于小程序筛选；留空表示不分类' : '分类由店长设置，摄影师没有权限修改'}
        />
        <Text style={styles.current}>
          当前状态：{photo?.featured ? '首页精选' : '普通'} · 排序 {photo?.sort ?? 0}
        </Text>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button
          title="删除这张客片"
          variant="danger"
          block
          onPress={() =>
            Alert.alert('删除这张客片？', '小程序客片墙里也会消失，删除后不可恢复', [
              { text: '取消', style: 'cancel' },
              { text: '删除', style: 'destructive', onPress: () => void removePhoto(photo?.id ?? '') },
            ])
          }
        />
      </View>
    </Sheet>
  )

  function submitBody() {
    const body: Parameters<typeof api.updateContentPhoto>[1] = { title: title.trim() || '未命名' }
    // 分类是店长专属字段，摄影师不提交，避免 403 把整次保存带崩
    if (isAdmin) body.category = category.trim()
    return body
  }

  async function removePhoto(id: string) {
    setBusy(true)
    setError(null)
    try {
      await api.deletePhoto(id)
      invalidate('admin:content')
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败')
    } finally {
      setBusy(false)
    }
  }
}

const styles = StyleSheet.create({
  current: { fontSize: 12, color: c.muted },
  error: { fontSize: 12, color: c.danger },
})
