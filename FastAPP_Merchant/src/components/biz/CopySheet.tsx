import { useEffect, useState } from 'react'
import { StyleSheet, Text } from 'react-native'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { Sheet } from '@/components/ui/Sheet'
import { c } from '@/theme/tokens'

interface Props {
  open: boolean
  onClose: () => void
  /** 订单里已有的目录（服务端 copyFolder），有就回填 */
  initialFolder?: string
  onSubmit: (folder: string) => Promise<void>
}

/**
 * 拷贝完成：后端要求带上「摄影电脑上的目录」才允许 copying → copied。
 * 手机端没法选目录，所以让商家手填/粘贴路径（和桌面端同一个字段、同一份校验）。
 */
export function CopySheet({ open, onClose, initialFolder, onSubmit }: Props) {
  const [folder, setFolder] = useState(initialFolder ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 每次打开都回到服务端当前值，避免上一次输入残留
  useEffect(() => {
    if (open) {
      setFolder(initialFolder ?? '')
      setError(null)
    }
  }, [open, initialFolder])

  async function submit() {
    const value = folder.trim()
    if (!value) {
      setError('请先填拷贝目录')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await onSubmit(value)
    } catch (e) {
      setError(e instanceof Error ? e.message : '提交失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={open}
      title="绑定拷贝目录"
      onClose={onClose}
      footer={
        <Button
          title="标记拷贝完成"
          variant="primary"
          size="lg"
          block
          loading={busy}
          disabled={!folder.trim()}
          onPress={submit}
        />
      }
    >
      <Field
        label="拷贝目录"
        value={folder}
        onChange={setFolder}
        placeholder="例如 D:\\2026-12-06_林小雨_正片"
        hint="填摄影电脑上原片所在的文件夹。服务器只记路径，不搬原图。"
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </Sheet>
  )
}

const styles = StyleSheet.create({
  error: { fontSize: 12, color: c.danger },
})
