import { View, Text } from '@tarojs/components'
import Taro, { useDidShow } from '@tarojs/taro'
import { useState } from 'react'
import { api } from '@/api'
import { PageShell } from '@/components/layout/PageShell'
import { PhotoGrid } from '@/components/biz/PhotoGrid'
import { FillRow } from '@/components/common/FillRow'
import { Chip } from '@/components/ui/Chip'
import { useQuery } from '@/hooks/useQuery'
import { takeGalleryPreset } from '@/lib/navigate'

/** 客片：按"本站品牌"筛选 + 两列瀑布流 + 大图预览 */
export default function GalleryPage() {
  const [picked, setPicked] = useState(() => takeGalleryPreset() ?? '')
  const { data, loading, error, reload } = useQuery('site', () => api.site())

  // tabBar 页不会重建，首页点不同品牌时要重新读一次预选品牌
  useDidShow(() => {
    const preset = takeGalleryPreset()
    if (preset) setPicked(preset)
  })

  /** 品牌由后端下发（site.partners），后台增删品牌这里自动跟着变 */
  const partners = data?.partners ?? []
  // 不给全部：客片只按品牌看，默认落在第一个品牌；后台没配品牌时才退回全部照片
  const current = partners.find((p) => p.id === picked) ?? partners[0]
  const photos = (data?.photos ?? []).filter((p) => (current ? p.brandId === current.id : true))

  return (
    <PageShell loading={loading && !data} error={error} onRetry={reload} padded={false}>
      <View className="sticky top-0 z-10 bg-background px-5 pb-3 pt-3">
        <FillRow min={96} gap={8}>
          {partners.map((item) => (
            <Chip
              key={item.id}
              active={current?.id === item.id}
              className="w-full justify-center"
              onClick={() => setPicked(item.id)}
            >
              {item.name}
            </Chip>
          ))}
        </FillRow>
        {current ? (
          <Text className="mt-2 block text-[12px] text-muted-foreground">
            {current.name} · {current.category}
          </Text>
        ) : null}
      </View>

      <View className="px-3 pb-8 pt-1">
        {photos.length === 0 ? (
          <PageShell empty emptyTitle="这个品牌还没有客片" emptyDescription="换个品牌看看，或者联系我们拍一组" />
        ) : (
          <PhotoGrid
            items={photos}
            onClick={(photo) =>
              Taro.previewImage({
                current: photo.url,
                urls: photos.map((p) => p.url),
              })
            }
          />
        )}
      </View>
    </PageShell>
  )
}
