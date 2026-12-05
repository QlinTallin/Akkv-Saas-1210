import { View, Text } from '@tarojs/components'

export interface DocSection {
  heading: string
  paragraphs?: string[]
  items?: string[]
}

interface DocViewProps {
  title: string
  updatedAt: string
  intro?: string
  sections: DocSection[]
}

/** 静态文档页（隐私政策 / 公告 / 信息清单），统一样式，内容由调用方传入 */
export function DocView({ title, updatedAt, intro, sections }: DocViewProps) {
  return (
    <View className="px-5 pb-12 pt-5">
      <View className="text-[22px] font-semibold leading-snug text-foreground">{title}</View>
      <View className="mt-1 text-[12px] text-muted-foreground">最近更新：{updatedAt}</View>

      {intro ? (
        <View className="neu-card mt-4 p-4 text-[15px] leading-relaxed text-foreground/80">{intro}</View>
      ) : null}

      <View className="mt-5 flex flex-col gap-5">
        {sections.map((section) => (
          <View key={section.heading}>
            <View className="mb-2 text-[15px] font-medium text-foreground">{section.heading}</View>
            {section.paragraphs?.map((paragraph) => (
              <Text key={paragraph} className="mb-2 block text-[15px] leading-relaxed text-foreground/75">
                {paragraph}
              </Text>
            ))}
            {section.items?.map((item) => (
              <View key={item} className="mb-1.5 flex items-start gap-2">
                <View className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-primary/60" />
                <Text className="flex-1 text-[15px] leading-relaxed text-foreground/75">{item}</Text>
              </View>
            ))}
          </View>
        ))}
      </View>

      <View className="mt-8 text-center text-[12px] text-muted-foreground/70">
        如对本文档有疑问，可在「意见反馈」中联系我们
      </View>
    </View>
  )
}
