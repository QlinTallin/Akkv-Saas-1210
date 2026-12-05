import { View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { api } from '@/api'
import { Button } from '@/components/ui/Button'
import { Chip } from '@/components/ui/Chip'
import { Field } from '@/components/ui/Field'
import { useForm } from '@/hooks/useForm'
import { useMutation } from '@/hooks/useQuery'
import { toast } from '@/lib/feedback'

const TYPES = ['功能建议', '订单问题', '图片质量', '其他']

/** 意见反馈 —— 提交到后端，由商家在后台查看 */
export default function FeedbackPage() {
  const send = async (values: { type: string; content: string; contact: string }) => {
    await submit.run(values)
  }

  const form = useForm({
    initial: { type: TYPES[0], content: '', contact: '' },
    validate: (values) => {
      const errors: Record<string, string> = {}
      if (!values.content.trim()) errors.content = '请描述你遇到的问题'
      else if (values.content.trim().length < 5) errors.content = '再多写几个字，方便我们定位问题'
      return errors
    },
    onSubmit: send,
  })

  const submit = useMutation(
    (values: { type: string; content: string; contact: string }) => api.sendFeedback(values),
    {
      onSuccess: () => {
        toast.success('感谢反馈，我们会尽快回复')
        setTimeout(() => Taro.navigateBack(), 800)
      },
      onError: (message) => toast.error(message),
    },
  )

  return (
    <View className="flex flex-col gap-4 px-5 pb-10 pt-4">
      <View className="neu-card p-4">
        <View className="text-[15px] font-medium text-foreground">反馈类型</View>
        <View className="mt-2 flex flex-wrap gap-2">
          {TYPES.map((item) => (
            <Chip
              key={item}
              active={form.values.type === item}
              onClick={() => form.set('type', item)}
            >
              {item}
            </Chip>
          ))}
        </View>
      </View>

      <View className="neu-card p-4">
        <Field
          label="问题描述"
          multiline
          value={form.values.content}
          onChange={(value) => form.set('content', value)}
          placeholder="描述越具体越好：哪个页面、点了什么、期望什么结果"
          maxlength={500}
          error={form.errors.content}
        />
        <View className="mt-3">
          <Field
            label="联系方式（选填）"
            value={form.values.contact}
            onChange={(value) => form.set('contact', value)}
            placeholder="手机号或微信号，方便我们回复你"
            maxlength={32}
          />
        </View>
      </View>

      <Button
        variant="primary"
        size="lg"
        block
        loading={submit.submitting}
        onClick={() => void form.submit()}
      >
        提交反馈
      </Button>

      <View className="text-center text-[12px] leading-relaxed text-muted-foreground/70">
        我们会在 1-2 个工作日内回复；紧急问题请直接微信联系工作室
      </View>
    </View>
  )
}
