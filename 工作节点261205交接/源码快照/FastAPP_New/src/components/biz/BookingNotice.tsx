import { View } from '@tarojs/components'

export interface BookingNoticeProps {
  /** 简短版须知，每行一条（后端 config.policies['booking.tips_brief']） */
  tips: string[]
  onMore?: () => void
}

/**
 * 预约须知（简短版）—— 旧版写在 booking 页面里 27 行 JSX。
 * 完整版在 notice 页，文案同源（后端 policies['booking.tips']），
 * 所以改规则不需要发版，只需要后台改文案。
 */
export function BookingNotice({ tips, onMore }: BookingNoticeProps) {
  if (tips.length === 0) return null

  return (
    <View className="neu-card flex flex-col gap-3 p-5">
      <View className="flex flex-row items-center gap-2">
        <View className="i-mdi-information-outline text-[22px] text-secondary" />
        <View className="text-[18px] font-bold text-foreground">预约须知</View>
      </View>

      {tips.map((tip) => (
        <View key={tip} className="flex flex-row items-start gap-2">
          <View className="i-mdi-check-circle mt-1 text-[18px] text-secondary" />
          <View className="flex-1 text-[15px] leading-relaxed text-foreground/85">{tip}</View>
        </View>
      ))}

      <View className="neu-btn mt-1" onClick={onMore}>
        <View className="flex flex-row items-center justify-center gap-1 py-2.5">
          <View className="i-mdi-open-in-new text-[18px] text-secondary" />
          <View className="text-[15px] text-foreground">查看完整预约须知</View>
        </View>
      </View>
    </View>
  )
}
