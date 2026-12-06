import Taro from '@tarojs/taro'
import { STORAGE_KEYS } from '@/shared/constants'

/** 路由表：所有跳转只认这里的字符串，改路径不会漏改 */
export const routes = {
  home: '/pages/home/index',
  gallery: '/pages/gallery/index',
  booking: '/pages/booking/index',
  contact: '/pages/contact/index',
  equipment: '/pages/equipment/index',
  orderPay: (id: string) => `/pages/order-pay/index?id=${id}`,
  /** 选图页：3 列缩略图点选，提交给工作室出试修 */
  selectPhotos: (id: string) => `/pages/select-photos/index?id=${id}`,
  comicCon: (id: string) => `/pages/comic/index?id=${encodeURIComponent(id)}`,
  orders: '/pages/orders/index',
  coupons: '/pages/coupons/index',
  login: '/pages/login/index',
  /** 只绑手机号模式：标题/按钮变成"绑定手机号"，完成后退回预约页 */
  loginBind: '/pages/login/index?bind=1',
  feedback: '/pages/feedback/index',
  notice: '/pages/notice/index',
  privacy: '/pages/privacy/index',
  collectedInfo: '/pages/collected-info/index',
  sharedInfo: '/pages/shared-info/index',
  kitchenSink: '/pages/kitchen-sink/index',
} as const

export function go(url: string): Promise<TaroGeneral.CallbackResult> {
  return Taro.navigateTo({ url })
}

export function replace(url: string): Promise<TaroGeneral.CallbackResult> {
  return Taro.redirectTo({ url })
}

/**
 * 打开 tabBar 页。
 * 必须用 switchTab —— 用 navigateTo 打开 tabBar 页会报
 * "Page route 错误 / routeDone with a webviewId N is not found"，并把路由栈搞坏，
 * 后续页面会出现渲染不完整（这个坑我们踩过一次）。
 */
export function goTab(url: string): Promise<TaroGeneral.CallbackResult> {
  return Taro.switchTab({ url })
}

export function back(delta = 1): Promise<TaroGeneral.CallbackResult> {
  return Taro.navigateBack({ delta })
}

/**
 * 跳转到 tabBar 页并带上预选参数。
 * switchTab 不支持 query，所以参数走 storage —— 这也是老系统"预约页不记预选"的修法。
 */
export function goBookingPreset(preset: { date?: string; packageId?: string }): Promise<TaroGeneral.CallbackResult> {
  if (preset.date) Taro.setStorageSync(STORAGE_KEYS.preselectDate, preset.date)
  if (preset.packageId) Taro.setStorageSync(STORAGE_KEYS.preselectPackage, preset.packageId)
  return Taro.switchTab({ url: routes.booking })
}

export function takeBookingPreset(): { date?: string; packageId?: string } {
  const date = (Taro.getStorageSync(STORAGE_KEYS.preselectDate) as string) || undefined
  const packageId = (Taro.getStorageSync(STORAGE_KEYS.preselectPackage) as string) || undefined
  Taro.removeStorageSync(STORAGE_KEYS.preselectDate)
  Taro.removeStorageSync(STORAGE_KEYS.preselectPackage)
  return { date, packageId }
}

/** 首页点某位摄影师/品牌 → 客片页直接落在对应分类 */
export function goGalleryPreset(category?: string): Promise<TaroGeneral.CallbackResult> {
  if (category) Taro.setStorageSync(STORAGE_KEYS.preselectCategory, category)
  return Taro.switchTab({ url: routes.gallery })
}

export function takeGalleryPreset(): string | undefined {
  const category = (Taro.getStorageSync(STORAGE_KEYS.preselectCategory) as string) || ''
  Taro.removeStorageSync(STORAGE_KEYS.preselectCategory)
  return category || undefined
}
