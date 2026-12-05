import { View } from '@tarojs/components'
import { api } from '@/api'
import { PageShell } from '@/components/layout/PageShell'
import { useQuery } from '@/hooks/useQuery'

/**
 * 预约须知（完整版）
 * 文案来自后端 `GET /api/site` 的 config.policies['booking.tips']：
 * 以 `\n` 分行，`【xxx】` 整行是章节标题，其余是条目 —— 与旧版同一套约定，
 * 这样运营在后台改规则不需要发版。
 */
export default function NoticePage() {
  const { data, loading, error, reload } = useQuery('site', () => api.site())
  const raw = data?.config.policies?.['booking.tips'] ?? ''
  const lines = raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  return (
    <PageShell loading={loading && !data} error={error} onRetry={reload} padded={false} empty={!loading && lines.length === 0}>
      <View className="flex flex-col gap-4 px-4 pb-10 pt-4">
        <View className="neu-card flex flex-col gap-2 p-5">
          <View className="flex flex-row items-center gap-2">
            <View className="i-mdi-clipboard-text-clock-outline text-[26px] text-secondary" />
            <View className="text-[22px] font-bold text-foreground">预约须知</View>
          </View>
          <View className="text-[15px] leading-relaxed text-muted-foreground">
            请在提交预约前仔细阅读以下全部规则，提交预约即视为您已知悉并同意本须知。
          </View>
        </View>

        {lines.map((line) => {
          const heading = line.match(/^【(.+)】$/)
          if (heading) {
            return (
              <View key={line} className="neu-card flex flex-row items-center gap-3 p-4">
                <View className="i-mdi-clipboard-text-outline text-[22px] text-secondary" />
                <View className="text-[18px] font-bold text-foreground">{heading[1]}</View>
              </View>
            )
          }
          return (
            <View key={line} className="flex flex-row items-start gap-2 px-2">
              <View className="i-mdi-check-circle mt-1 text-[18px] text-secondary" />
              <View className="flex-1 text-[15px] leading-relaxed text-muted-foreground">{line}</View>
            </View>
          )
        })}

        <View className="px-2 text-[15px] text-muted-foreground">
          如对以上规则有任何疑问，欢迎通过「联系我们」页面与我们沟通确认。
        </View>
      </View>
    </PageShell>
  )
}
