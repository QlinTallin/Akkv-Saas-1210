import { useEffect, useMemo, useState } from 'react'
import { api } from '@/api'
import { useQuery } from './useQuery'
import { takeBookingDraft } from '@/lib/booking-draft'
import { takeBookingPreset } from '@/lib/navigate'
import { monthOf, todayStr } from '@/shared/format'
import { DEFAULT_CONFIG } from '@/shared/constants'
import { calcAmounts, subtotalOf } from '@/shared/pricing'
import { toast } from '@/lib/feedback'
import type { LocationType, Photographer, SlotOption } from '@/shared/types'

/**
 * 预约草稿状态。
 * 旧 booking 页 912 行 / 19 个 useState 的全部状态都在这里，
 * 页面只负责把返回值排成 UI。这样页面能压到 80 行以内。
 *
 * 时段改成"按套系时长推导"（D-14/D-26）：
 *   月份接口只给每天还剩多少分钟，具体时段要带着 packageId 问 /api/schedules/day，
 *   因为同一个日子，两小时的正片和半小时的场照能排的场次完全不同。
 */
export function useBookingDraft() {
  const preset = useMemo(() => takeBookingPreset(), [])
  /**
   * 游客去绑手机号前暂存的草稿（lib/booking-draft.ts）。
   * 只在挂载时取一次；带 preset 从别处跳进来时以 preset 为准（那是用户刚点的选择）。
   */
  const restored = useMemo(() => takeBookingDraft(), [])
  const initialDate = preset.date ?? restored?.date ?? ''
  const initialPackageId = preset.packageId ?? restored?.packageId ?? ''
  /**
   * 只有"日期+套系"跟草稿一致时才恢复时段：
   * 否则会把 A 套系的时段安到 B 上，提交时的时长就对不上了。
   */
  const restoredSlotStart = useMemo(() => {
    if (!restored?.slotStart) return undefined
    if (preset.date && preset.date !== restored.date) return undefined
    if (preset.packageId && preset.packageId !== restored.packageId) return undefined
    return restored.slotStart
  }, [preset, restored])

  const [photographer, setPhotographer] = useState<Photographer>(restored?.photographer ?? 'qinglin')
  const [month, setMonth] = useState(() => monthOf(initialDate || todayStr()))
  const [date, setDate] = useState(initialDate)
  const [packageId, setPackageId] = useState(initialPackageId)
  const [slot, setSlot] = useState<SlotOption | undefined>()
  /** 草稿里的时段是否已处理过（恢复或放弃），避免 dayDetail 刷新时反复匹配 */
  const [slotRestored, setSlotRestored] = useState(!restoredSlotStart)
  const [guestCount, setGuestCount] = useState(
    () => (restored?.guestCount && restored.guestCount > 0 ? restored.guestCount : 1),
  )
  const [locationType, setLocationType] = useState<LocationType>(restored?.locationType ?? 'outdoor')

  const schedules = useQuery(`schedules:${month}:${photographer}`, () => api.schedules(month, photographer))
  const site = useQuery('site', () => api.site())
  const dayDetail = useQuery(
    `slots:${date}:${photographer}:${packageId}`,
    () => api.schedulesDay(date, photographer, packageId),
    { enabled: Boolean(date && packageId) },
  )

  /**
   * 恢复草稿里的时段：/api/schedules/day 得等 date+packageId 都定下来才请求，
   * 所以拿不到 SlotOption 的初始值 —— 只能等 slots 回来后按 start 重新匹配。
   */
  useEffect(() => {
    if (slotRestored || !restoredSlotStart) return
    // 用户在时段加载出来之前就改了日期/套系：草稿作废，不拿旧时段往新选择上套
    if (date !== restored?.date || packageId !== restored?.packageId) {
      setSlotRestored(true)
      return
    }
    if (!dayDetail.data) return
    setSlotRestored(true)
    const found = dayDetail.data.slots.find((s) => s.start === restoredSlotStart && s.available)
    if (found) setSlot(found)
    else toast.info('原来的时段不可约了，请重新选一个')
  }, [slotRestored, restoredSlotStart, dayDetail.data, date, packageId, restored])

  /** 运营配置：摄影师名单、定金规则、营业时间都由后端下发，前端只兜底 */
  const config = site.data?.config ?? DEFAULT_CONFIG
  const photographers = config.photographers.filter((p) => p.active !== false)

  const pkg = site.data?.packages.find((p) => p.id === packageId)
  /**
   * 报价以服务端为准：定金比例/下限从 settings 读（/api/site/quote），
   * 前端只在接口未返回时用同一套 shared/pricing 公式兜底，避免先显示错误金额。
   */
  const quote = useQuery(
    `quote:${packageId}:${photographer}:${guestCount}`,
    () => api.quote({ packageId, photographer, guestCount }),
    { enabled: Boolean(packageId && pkg) },
  )
  const day = schedules.data?.find((d) => d.date === date && d.photographer === photographer)
  /**
   * 当天日型：正片日 / 场照日 / 未指定。
   * 未指定（null）时保持旧行为 —— 两类套系都能约。
   */
  const dayKind = day?.kind ?? null
  const allPackages = site.data?.packages ?? []
  const packages = dayKind ? allPackages.filter((p) => p.serviceType === dayKind) : allPackages

  /**
   * 先选套系、后改日期/摄影师时，新那天的日型可能跟已选套系冲突。
   * 冲突就自动清空套系（并清时段），否则用户会带着一个"这天根本约不了"的套系下单。
   * 用 effect 而不是只写在 setDate 里：带 preset 从别的页面跳进来、或者排期后加载完，
   * 也走同一条兜底逻辑。
   */
  useEffect(() => {
    if (!dayKind || !pkg || pkg.serviceType === dayKind) return
    setPackageId('')
    setSlot(undefined)
    toast.info(`这天只能约${dayKind === 'changzhao' ? '场照' : '正片'}，已帮你清掉套系`)
  }, [dayKind, pkg])
  const subtotal = pkg ? subtotalOf(pkg, photographer, guestCount) : 0
  /** 接口没回来/失败时按同一公式降级，保证页面不跳价 */
  const amounts =
    quote.data ??
    calcAmounts(subtotal, 0, {
      rate: config.payment.depositRate,
      minDepositCents: config.payment.minDepositCents,
    })

  return {
    preset,
    /** 草稿里的联系方式（页面用它给 useForm 做初始值）；没有草稿时为 undefined */
    restoredContact: restored
      ? {
          name: restored.contactName ?? '',
          phone: restored.contactPhone ?? '',
          wechat: restored.contactWechat ?? '',
          note: restored.note ?? '',
        }
      : undefined,
    config,
    photographers,
    photographer,
    setPhotographer: (value: Photographer) => {
      setPhotographer(value)
      setSlot(undefined)
    },
    month,
    setMonth,
    days: schedules.data ?? [],
    date,
    setDate: (value: string) => {
      setDate(value)
      setSlot(undefined)
    },
    day,
    /** 当天日型；null = 未指定 */
    dayKind,
    dayDetail: dayDetail.data,
    slots: dayDetail.data?.slots ?? [],
    slotsLoading: dayDetail.loading,
    slot,
    setSlot,
    /** 已按当天日型过滤：未指定时是全部套系 */
    packages,
    packageId,
    /** 换套系会改变时长 → 已选时段必须清空，否则会带着旧时长下单 */
    setPackageId: (value: string) => {
      setPackageId(value)
      setSlot(undefined)
    },
    pkg,
    guestCount,
    setGuestCount,
    locationType,
    setLocationType,
    amounts,
    loading: (schedules.loading && !schedules.data) || (site.loading && !site.data),
    error: schedules.error ?? site.error ?? null,
    reload: () => {
      void schedules.reload()
      void site.reload()
    },
  }
}
