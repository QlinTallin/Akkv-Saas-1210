import { Image, ScrollView, View } from '@tarojs/components'
import Taro, { useRouter } from '@tarojs/taro'
import { api } from '@/api'
import { comicConStatus } from '@/components/biz/ComicConCard'
import { PageShell } from '@/components/layout/PageShell'
import { Button } from '@/components/ui/Button'
import { useQuery } from '@/hooks/useQuery'
import { toast } from '@/lib/feedback'
import { goBookingPreset } from '@/lib/navigate'
import { COMIC_STATUS_META } from '@/shared/constants'
import { formatDateCN, weekdayCN } from '@/shared/format'

/**
 * 漫展详情 —— 首页漫展卡点进来。
 * 宣传图来自后端 `comic_media`（`GET /api/site` 的 comicCons[].media）：
 * 顶部大图用 coverUrl（老数据只有它），下面横滑全部宣传图，点图走 Taro.previewImage 系统大图。
 * 已结束的场次不拦跳转 —— 宣传图仍然值得回看，只是预约按钮禁用。
 */
export default function ComicConPage() {
  const router = useRouter()
  const id = router.params.id ?? ''
  const { data, loading, error, reload } = useQuery('site', () => api.site())
  const item = data?.comicCons.find((c) => c.id === id)
  const media = item?.media ?? []
  const cover = item?.coverUrl || media[0]?.url || ''
  const status = item ? comicConStatus(item) : 'upcoming'
  const meta = COMIC_STATUS_META[status]

  const preview = (url: string) => {
    const urls = media.length > 0 ? media.map((m) => m.url) : cover ? [cover] : []
    if (!urls.length) return
    void Taro.previewImage({ current: url, urls })
  }

  const book = () => {
    if (!item) return
    if (status === 'ended') {
      toast.info('这场漫展已结束，去看看其他档期吧')
      return
    }
    void goBookingPreset({ date: item.startDate })
  }

  return (
    <PageShell
      loading={loading && !data}
      error={error}
      onRetry={reload}
      empty={!loading && !item}
      emptyTitle="没找到这场漫展"
      emptyDescription="可能已经下架，回首页看看其他档期吧"
      emptyIcon="i-mdi-tent"
      padded={false}
    >
      {item ? (
        <View className="flex flex-col gap-4 pb-10">
          <View className="relative h-[230px] w-full overflow-hidden bg-border/40">
            {cover ? (
              <Image className="h-full w-full" src={cover} mode="aspectFill" onClick={() => preview(cover)} />
            ) : (
              <View className="flex h-full w-full items-center justify-center">
                <View className="i-mdi-image-off-outline text-[40px] text-muted-foreground" />
              </View>
            )}
            <View className="absolute inset-x-0 bottom-0 bg-black/45 px-4 pb-3 pt-3">
              <View className="truncate text-[24px] font-bold text-white">{item.name}</View>
              <View className="mt-1.5 flex flex-row items-center gap-2">
                <View className={`flex flex-row items-center gap-0.5 rounded-full px-2 py-0.5 ${meta.cls}`}>
                  <View className={`${meta.icon} text-[11px]`} />
                  <View className="text-[11px] leading-none">{meta.label}</View>
                </View>
                <View className="text-[12px] text-white/85">
                  {formatDateCN(item.startDate)} – {formatDateCN(item.endDate)}
                </View>
                {media.length > 0 ? (
                  <View className="flex flex-row items-center gap-0.5 rounded-full bg-white/20 px-2 py-0.5 text-white">
                    <View className="i-mdi-image-multiple text-[11px]" />
                    <View className="text-[11px] leading-none">{media.length} 张</View>
                  </View>
                ) : null}
              </View>
            </View>
          </View>

          <View className="flex flex-col gap-3 px-4">
            <View className="neu-card flex flex-col gap-2 p-4">
              <View className="flex flex-row items-center gap-2">
                <View className="i-mdi-map-marker-outline text-[20px] text-primary" />
                <View className="flex-1 text-[15px] text-foreground">{item.location || '地点待定'}</View>
              </View>
              <View className="flex flex-row items-center gap-2">
                <View className="i-mdi-calendar-range text-[20px] text-primary" />
                <View className="flex-1 text-[15px] text-foreground">
                  {formatDateCN(item.startDate)}（{weekdayCN(item.startDate)}）– {formatDateCN(item.endDate)}（
                  {weekdayCN(item.endDate)}）
                </View>
              </View>
            </View>

            {item.description ? (
              <View className="neu-card flex flex-col gap-1.5 p-4">
                <View className="flex flex-row items-center gap-1.5">
                  <View className="i-mdi-text-box-outline text-[18px] text-secondary" />
                  <View className="text-[16px] font-bold text-foreground">关于这场漫展</View>
                </View>
                <View className="text-[15px] leading-relaxed text-muted-foreground">{item.description}</View>
              </View>
            ) : null}

            {media.length > 0 ? (
              <View className="flex flex-col gap-2">
                <View className="flex flex-row items-center justify-between">
                  <View className="flex flex-row items-center gap-1.5">
                    <View className="i-mdi-image-multiple-outline text-[18px] text-secondary" />
                    <View className="text-[16px] font-bold text-foreground">宣传图</View>
                  </View>
                  <View className="text-[12px] text-muted-foreground">横滑看更多 · 点击看大图</View>
                </View>
                <ScrollView scrollX enhanced showScrollbar={false} className="no-scrollbar">
                  <View className="flex flex-row gap-3 pb-2" style={{ width: 'max-content' }}>
                    {media.map((m, i) => (
                      <View
                        key={m.id}
                        className="relative h-[140px] w-[210px] shrink-0 overflow-hidden rounded-2xl bg-border/40"
                        onClick={() => preview(m.url)}
                      >
                        <Image className="h-full w-full" src={m.url} mode="aspectFill" lazyLoad />
                        {m.kind === 'banner' ? (
                          <View className="absolute left-2 top-2 rounded-full bg-black/50 px-2 py-0.5 text-[10px] text-white">
                            横幅
                          </View>
                        ) : null}
                        <View className="absolute bottom-2 right-2 rounded-full bg-black/50 px-2 py-0.5 text-[10px] text-white">
                          {i + 1}/{media.length}
                        </View>
                      </View>
                    ))}
                  </View>
                </ScrollView>
              </View>
            ) : null}

            <View className="mt-1">
              <Button
                block
                size="lg"
                variant="primary"
                disabled={status === 'ended'}
                icon={<View className="i-mdi-calendar-check-outline text-[20px]" />}
                onClick={book}
              >
                {status === 'ended' ? '本场已结束' : '去预约这场漫展'}
              </Button>
              <View className="mt-2 text-center text-[12px] text-muted-foreground">
                预约会带上漫展首日（{formatDateCN(item.startDate)}），可在预约页改档期
              </View>
            </View>
          </View>
        </View>
      ) : null}
    </PageShell>
  )
}
