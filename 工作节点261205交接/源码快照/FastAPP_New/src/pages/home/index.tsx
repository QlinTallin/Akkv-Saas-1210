import { View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { api } from '@/api'
import { HScroll, Section } from '@/components/common/Blocks'
import { PageShell } from '@/components/layout/PageShell'
import { BrandCard } from '@/components/biz/BrandCard'
import { ComicConCard } from '@/components/biz/ComicConCard'
import { EquipmentGrid } from '@/components/biz/EquipmentGrid'
import { FeaturedSwiper } from '@/components/biz/FeaturedSwiper'
import { HeroBanner } from '@/components/biz/HeroBanner'
import { PackageCard } from '@/components/biz/PackageCard'
import { useQuery } from '@/hooks/useQuery'
import { go, goBookingPreset, goGalleryPreset, routes } from '@/lib/navigate'
import type { ComicCon } from '@/shared/types'

/**
 * 首页 —— 只负责排布。
 * 旧版这个文件 395 行，自己管取数（useSiteInit + useDidShow + usePullDownRefresh + 3 个 state）
 * 和 6 个区块的内联 JSX；现在取数一行、每个区块一个组件。
 */
export default function HomePage() {
  const { data, loading, error, reload } = useQuery('site', () => api.site())
  const site = data

  const openBooking = () => {
    void goBookingPreset({})
  }

  // 点开漫展详情：宣传图横滑 + 档期；预约按钮在详情页里（已结束的场次仍可回看宣传图）
  const openComicCon = (item: ComicCon) => {
    void go(routes.comicCon(item.id))
  }

  return (
    <PageShell loading={loading && !site} error={error} onRetry={reload} padded={false}>
      {site ? (
        <View className="flex flex-col gap-7 px-4 pb-10 pt-3">
          <HeroBanner studio={site.studio} photo={site.photos.find((p) => p.hero) ?? site.photos[0]} />

          <Section
            title="精选客片"
            action="全部"
            onAction={() => Taro.switchTab({ url: routes.gallery })}
          >
            <FeaturedSwiper photos={site.photos.slice(0, 6)} onClick={() => Taro.switchTab({ url: routes.gallery })} />
          </Section>

          <Section title="拍摄套餐" subtitle="选好套餐去约档期" action="全部" onAction={openBooking}>
            <HScroll>
              {site.packages.map((item) => (
                <PackageCard key={item.id} item={item} onSelect={(pkg) => goBookingPreset({ packageId: pkg.id })} />
              ))}
            </HScroll>
          </Section>

          {site.comicCons.length > 0 ? (
            <Section title="漫展计划" icon="i-mdi-tent" subtitle="点开看宣传图与档期">
              <HScroll>
                {site.comicCons.map((item) => (
                  <ComicConCard key={item.id} item={item} onClick={openComicCon} />
                ))}
              </HScroll>
            </Section>
          ) : null}

          <EquipmentGrid items={site.equipment} onClick={() => go(routes.equipment)} />

          {site.partners.length > 0 ? (
            <Section title="本站品牌" icon="i-mdi-star-circle-outline">
              <BrandCard items={site.partners} onSelect={(brand) => void goGalleryPreset(brand.id)} />
            </Section>
          ) : null}

          <View className="flex flex-row gap-4">
            <View
              className="neu-btn-primary flex flex-1 items-center justify-center gap-1.5 py-4"
              onClick={openBooking}
            >
              <View className="i-mdi-calendar-month-outline text-[22px]" />
              <View className="text-[18px] font-semibold text-white">立即预约拍摄</View>
            </View>
            <View
              className="neu-btn flex flex-1 items-center justify-center gap-1.5 py-4"
              onClick={() => Taro.switchTab({ url: routes.contact })}
            >
              <View className="i-mdi-map-marker-outline text-[22px] text-primary" />
              <View className="text-[18px] font-semibold text-foreground">联系我们</View>
            </View>
          </View>

          <View className="text-center text-[15px] text-muted-foreground">
            © {site.studio.foundedYear} {site.studio.name} · 记录每一次心动
          </View>
        </View>
      ) : null}
    </PageShell>
  )
}
