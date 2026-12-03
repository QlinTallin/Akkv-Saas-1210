import { View } from '@tarojs/components'
import { useState } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Chip'
import { Field } from '@/components/ui/Field'
import { Price } from '@/components/ui/Price'
import { Segmented } from '@/components/ui/Segmented'
import { Sheet } from '@/components/ui/Sheet'
import { Skeleton } from '@/components/ui/Skeleton'
import { Spinner } from '@/components/ui/Spinner'
import { StatusTag } from '@/components/ui/StatusTag'
import { Section } from '@/components/common/Blocks'
import { EmptyState, ErrorState } from '@/components/common/States'
import { ORDER_STATUS_ORDER } from '@/shared/constants'

/**
 * 组件陈列页 —— 开发期专用。
 * 所有组件在一屏可看可点，改 props 立刻看到效果，比读页面代码快。
 */
export default function KitchenSinkPage() {
  const [sheet, setSheet] = useState(false)
  const [seg, setSeg] = useState('a')
  const [chip, setChip] = useState('mdi')
  const [text, setText] = useState('')

  return (
    <View className="flex flex-col gap-6 px-5 pb-16 pt-4">
      <Section title="Button">
        <View className="flex flex-wrap gap-2">
          <Button variant="primary" size="sm">主要</Button>
          <Button variant="default" size="sm">次要</Button>
          <Button variant="ghost" size="sm">幽灵</Button>
          <Button variant="danger" size="sm">危险</Button>
          <Button variant="link">链接</Button>
          <Button variant="primary" loading>加载中</Button>
          <Button variant="primary" disabled>禁用</Button>
        </View>
        <View className="mt-3">
          <Button variant="primary" block>整行按钮</Button>
        </View>
      </Section>

      <Section title="Badge / StatusTag">
        <View className="flex flex-wrap gap-2">
          <Badge tone="primary">primary</Badge>
          <Badge tone="success">success</Badge>
          <Badge tone="warning">warning</Badge>
          <Badge tone="danger">danger</Badge>
          <Badge tone="info">info</Badge>
          <Badge tone="muted">muted</Badge>
        </View>
        <View className="mt-3 flex flex-wrap gap-2">
          {ORDER_STATUS_ORDER.map((status) => (
            <StatusTag key={status} status={status} />
          ))}
        </View>
      </Section>

      <Section title="Chip / Segmented">
        <View className="flex flex-wrap gap-2">
          {['mdi', 'lucide', 'cos'].map((item) => (
            <Chip key={item} active={chip === item} onClick={() => setChip(item)}>
              {item}
            </Chip>
          ))}
        </View>
        <View className="mt-3">
          <Segmented
            options={[
              { value: 'a', label: '全部' },
              { value: 'b', label: '待拍摄', badge: 3 },
              { value: 'c', label: '已交付' },
            ]}
            value={seg}
            onChange={setSeg}
          />
        </View>
      </Section>

      <Section title="Price">
        <View className="flex items-end gap-4">
          <Price cents={23800} size="lg" />
          <Price cents={30000} size="md" original={36000} />
          <Price cents={8800} size="sm" suffix="/人" />
        </View>
      </Section>

      <Section title="Card / Skeleton">
        <Card className="p-4">neu-card：默认浮起卡片</Card>
        <View className="mt-3">
          <Card inset className="p-4">neu-inset：内凹容器（列表项用）</Card>
        </View>
        <View className="mt-3">
          <Skeleton rows={3} />
        </View>
      </Section>

      <Section title="Field">
        <Field label="单行输入" value={text} onChange={setText} placeholder="输入点什么" />
        <View className="mt-3">
          <Field label="多行输入" multiline value="" onChange={() => undefined} placeholder="多行文本" />
        </View>
        <View className="mt-3">
          <Field label="带错误" value="" onChange={() => undefined} error="这里有个错误提示" />
        </View>
      </Section>

      <Section title="状态页">
        <View className="neu-card p-4">
          <EmptyState title="没有内容" description="换个筛选条件试试" />
        </View>
        <View className="mt-3 neu-card p-4">
          <ErrorState message="请求失败：接口超时" onRetry={() => undefined} />
        </View>
        <View className="mt-3 flex items-center justify-center gap-3 py-4">
          <Spinner size="sm" />
          <Spinner />
          <Spinner size="lg" />
        </View>
      </Section>

      <Section title="Sheet">
        <Button variant="default" block onClick={() => setSheet(true)}>
          打开底部弹层
        </Button>
        <Sheet open={sheet} title="弹层标题" subtitle="副标题说明" onClose={() => setSheet(false)}>
          <View className="py-6 text-center text-[15px] text-muted-foreground">
            弹层内容区，可滚到底部安全区
          </View>
        </Sheet>
      </Section>
    </View>
  )
}
