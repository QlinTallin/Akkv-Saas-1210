import { useState } from 'react'
import { Text } from 'react-native'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { Sheet } from '@/components/ui/Sheet'
import { c, s } from '@/theme/tokens'

interface Props {
  open: boolean
  onClose: () => void
  initialUrl?: string
  onSubmit: (url: string) => Promise<void>
}

/** 发成片：客户拿到的是网盘链接（旧版就是这样，成片不进小程序） */
export function DeliverySheet({ open, onClose, initialUrl, onSubmit }: Props) {
  const [url, setUrl] = useState(initialUrl ?? '')
  return (
    <Sheet
      open={open}
      title="发送成片链接"
      onClose={onClose}
      footer={
        <Button
          title="确认发送"
          variant="primary"
          size="lg"
          block
          disabled={!url.trim()}
          onPress={() => onSubmit(url.trim())}
        />
      }
    >
      <Field
        label="网盘链接"
        value={url}
        onChange={setUrl}
        placeholder="https://pan.baidu.com/s/..."
        hint="客户在小程序「我的订单」里能直接复制这个链接"
        required
      />
      <Text style={{ fontSize: 12, color: c.muted, lineHeight: 18, paddingTop: s.xs }}>
        建议设置提取码后把链接和提取码写在同一条里，客户复制一次就够。
      </Text>
    </Sheet>
  )
}
