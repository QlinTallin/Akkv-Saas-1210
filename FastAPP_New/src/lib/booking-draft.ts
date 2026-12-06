import Taro from '@tarojs/taro'
import { STORAGE_KEYS } from '@/shared/constants'
import type { LocationType, Photographer } from '@/shared/types'

/**
 * 预约草稿 —— 为"游客去绑手机号"这条链路服务。
 *
 * 游客在预约页可能已经选好套系/日期/时段、填了联系方式，点「去绑定」会跳到
 * login 页；如果预约页在 H5/重启后被重新挂载，内存里的状态就没了，所以离开
 * 前把这一份选择写进 storage，回来自动恢复。只存"恢复 UI 需要的最小信息"，
 * 时段只存 start，回来后在当天时段列表里按 start 重新匹配（end/available
 * 以服务端最新排期为准，不拿旧数据下单）。
 */
export interface BookingDraft {
  photographer: Photographer
  date: string
  packageId: string
  /** 已选时段的开始时间（HH:mm）；回来时按它匹配当天时段 */
  slotStart?: string
  guestCount: number
  locationType: LocationType
  contactName: string
  contactPhone: string
  contactWechat: string
  note: string
  savedAt: number
}

/** 草稿最长保留 24 小时：排期/套系可能已变，太旧的草稿恢复出来只会误导用户 */
const DRAFT_TTL = 24 * 60 * 60 * 1000
const PHOTOGRAPHER_VALUES: Photographer[] = ['qinglin', 'xiaqi']

function isBookingDraft(value: unknown): value is BookingDraft {
  if (!value || typeof value !== 'object') return false
  const draft = value as Partial<BookingDraft>
  return (
    typeof draft.date === 'string' &&
    draft.date.length > 0 &&
    typeof draft.packageId === 'string' &&
    typeof draft.savedAt === 'number' &&
    PHOTOGRAPHER_VALUES.includes(draft.photographer as Photographer)
  )
}

/** 离开预约页去绑手机号前调用 */
export function saveBookingDraft(draft: BookingDraft): void {
  try {
    Taro.setStorageSync(STORAGE_KEYS.bookingDraft, draft)
  } catch {
    // 存储不可用（隐私模式/配额满）就算了：路由栈里的页面通常还活着，内存状态不会丢
  }
}

/** 取出草稿并从 storage 删除：只恢复一次，避免下次进页面把旧选择盖回来 */
export function takeBookingDraft(): BookingDraft | undefined {
  try {
    const raw = Taro.getStorageSync(STORAGE_KEYS.bookingDraft) as unknown
    Taro.removeStorageSync(STORAGE_KEYS.bookingDraft)
    if (!isBookingDraft(raw)) return undefined
    if (Date.now() - raw.savedAt > DRAFT_TTL) return undefined
    return raw
  } catch {
    return undefined
  }
}

/** 页面还在路由栈里时清掉 storage 里的副本，避免之后重进页面恢复过期草稿 */
export function clearBookingDraft(): void {
  try {
    Taro.removeStorageSync(STORAGE_KEYS.bookingDraft)
  } catch {
    // ignore
  }
}
