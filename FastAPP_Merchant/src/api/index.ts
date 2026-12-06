import { EP } from './endpoints'
import { request, uploadImage } from './http'
import { getApiBase } from '@/lib/storage'
import type {
  CreateOrderInput,
  AdminCoupon,
  AuthResult,
  ContentBundle,
  ContentEquipment,
  ContentPackage,
  Coupon,
  CouponCode,
  CreateCouponInput,
  EquipCheck,
  Me,
  Order,
  OrderFull,
  Photo,
  Photographer,
  ScheduleDay,
  ScheduleWindow,
  ServiceType,
} from './types'
import type { MerchantAction } from '@/lib/order-status'

export interface AdminOrderQuery {
  date?: string
  status?: string
  filter?: 'today' | 'recent7'
  limit?: number
}

export const api = {
  // ---- 登录 ----
  sendPhoneCode: (phone: string) =>
    request<{ sent: boolean; devCode?: string }>('POST', EP.auth.phoneCode, {
      data: { phone },
      auth: false,
    }),

  phoneLogin: (phone: string, code: string) =>
    request<AuthResult>('POST', EP.auth.phoneLogin, { data: { phone, code }, auth: false }),

  me: () => request<Me>('GET', EP.auth.me),

  health: () => request<{ ok: boolean; time: string }>('GET', EP.health, { auth: false }),

  // ---- 订单 ----
  adminOrders: (q: AdminOrderQuery = {}) =>
    request<Order[]>('GET', withQuery(EP.admin.orders, q)),

  order: (id: string) => request<Order>('GET', EP.order(id)),

  orderAction: (id: string, action: MerchantAction, payload?: Record<string, unknown>) =>
    request<Order>('PATCH', EP.admin.orderAction(id), { data: { action, ...payload } }),

  /** 一单的全部材料（计划、设备、文件、沟通） */
  orderFull: (id: string) => request<OrderFull>('GET', EP.admin.orderFull(id)),

  /** 行程确认：只改勾选状态，幂等，可断网重发 */
  createOrder: (input: CreateOrderInput) =>
    request<{ id: string; orderNo?: string }>('POST', EP.admin.orders, { data: input }),

  checkEquipment: (id: string, items: Array<{ id: string; state: EquipCheck; note?: string }>) =>
    request<{ updated: number; missing: string[] }>('POST', EP.admin.equipmentCheck(id), {
      data: { items },
    }),

  // ---- 排期 ----
  adminSchedules: (month: string, photographer: Photographer) =>
    request<ScheduleDay[]>('GET', withQuery(EP.admin.schedules, { month, photographer })),

  /** 某天的手排时段（空数组 = 回落到「营业时间 + 套系时长」自动切分） */
  adminWindows: (date: string, photographer: Photographer) =>
    request<{ date: string; photographer: Photographer; windows: ScheduleWindow[] }>(
      'GET',
      withQuery(EP.admin.windows, { date, photographer }),
    ),

  /** 覆盖式保存某天的手排时段（删光即回落自动切分） */
  replaceWindows: (input: { date: string; photographer: Photographer; windows: ScheduleWindow[] }) =>
    request<{ date: string; photographer: Photographer; windows: ScheduleWindow[] }>('PUT', EP.admin.windows, {
      data: input,
    }),

  /** 整天休息 / 开放（force=true 可强关有在途订单的日子） */
  setScheduleDay: (input: {
    date: string
    photographer: Photographer
    status: 'open' | 'rest'
    note?: string | null
    mode?: ServiceType | null
    force?: boolean
  }) => request<{ ok: boolean; date: string; status: string }>('PUT', EP.admin.scheduleDay, { data: input }),

  /** 日型：正片日 / 场照日 / 未指定 */
  setScheduleDayKind: (date: string, photographer: Photographer, kind: ServiceType | null) =>
    request<{ ok: boolean; kind: ServiceType | null }>('PATCH', EP.admin.scheduleDayKind(date), {
      data: { photographer, kind },
    }),

  adminSettings: () =>
    request<{
      businessHours: {
        opensAt: string
        closesAt: string
        defaultDurationMin: number
        defaultBufferMin: number
        minSellableMin: number
        closedWeekdays: number[]
      } | null
      payment: Record<string, unknown> | null
      policies: Record<string, unknown> | null
    }>('GET', EP.admin.settings),

  // ---- 订单材料：文件 / 沟通 / 完单 ----
  addOrderFile: (
    id: string,
    input: {
      kind: 'raw' | 'retouch' | 'final' | 'preview' | 'plan' | 'other'
      name: string
      url: string
      size?: number
      note?: string
    },
  ) => request<{ id: string }>('POST', EP.admin.orderFiles(id), { data: input }),

  deleteOrderFile: (id: string, fileId: string) =>
    request<{ ok: boolean }>('DELETE', EP.admin.orderFile(id, fileId)),

  addOrderMessage: (
    id: string,
    input: { body: string; stage?: string; sender?: 'customer' | 'studio' },
  ) =>
    request<{ id: string }>('POST', EP.admin.orderMessages(id), {
      data: { stage: 'retouch', sender: 'studio', ...input },
    }),

  finalizeOrder: (id: string) => request<Order>('POST', EP.admin.orderFinalize(id), { data: {} }),


  // ---- 营销：优惠券 ----
  adminCoupons: () => request<AdminCoupon[]>('GET', EP.admin.coupons),

  createCoupon: (input: CreateCouponInput) =>
    request<{ id: string }>('POST', EP.admin.coupons, { data: input }),

  updateCoupon: (
    id: string,
    patch: { active?: boolean; stock?: number; validTo?: string; code?: string | null },
  ) => request<{ ok: boolean }>('PATCH', EP.admin.coupon(id), { data: patch }),

  deleteCoupon: (id: string) => request<{ ok: boolean }>('DELETE', EP.admin.coupon(id)),

  couponCodes: (id: string) => request<CouponCode[]>('GET', EP.admin.couponCodes(id)),

  createCouponCodes: (id: string, input: { count: number; prefix?: string }) =>
    request<{ created: number; codes: string[] }>('POST', EP.admin.couponCodes(id), { data: input }),

  grantCoupon: (id: string, phone: string) =>
    request<{ ok: boolean }>('POST', EP.admin.couponGrant(id), { data: { phone } }),

  // ---- 内容：客片 / 套餐 / 漫展 / 设备台账 ----
  adminContent: () => request<ContentBundle>('GET', EP.admin.content),

  updatePackage: (
    id: string,
    patch: Partial<
      Pick<
        ContentPackage,
        | 'name'
        | 'description'
        | 'price'
        | 'price_xiaqi'
        | 'duration'
        | 'duration_min'
        | 'buffer_min'
        | 'retouch_count'
        | 'per_person'
        | 'min_guests'
        | 'active'
        | 'sort'
      >
    >,
  ) => request<{ ok: boolean }>('PATCH', EP.admin.contentPackage(id), { data: patch }),

  createComicCon: (input: {
    name: string
    coverUrl?: string
    startDate: string
    endDate: string
    location?: string
    description?: string
    sort?: number
  }) => request<{ id: string }>('POST', EP.admin.comicCons, { data: input }),

  updateComicCon: (
    id: string,
    patch: Partial<{
      name: string
      coverUrl: string
      startDate: string
      endDate: string
      location: string
      description: string
      sort: number
    }>,
  ) => request<{ ok: boolean }>('PATCH', EP.admin.comicCon(id), { data: patch }),

  deleteComicCon: (id: string) => request<{ ok: boolean }>('DELETE', EP.admin.comicCon(id)),

  addComicMedia: (id: string, input: { url: string; kind: 'poster' | 'banner' }) =>
    request<{ id: string }>('POST', EP.admin.comicMedia(id), { data: input }),

  updateContentPhoto: (
    id: string,
    patch: Partial<{ title: string; category: string; featured: boolean; hero: boolean; sort: number }>,
  ) => request<{ ok: boolean }>('PATCH', EP.admin.contentPhoto(id), { data: patch }),

  createEquipment: (input: {
    name: string
    category: ContentEquipment['category']
    brand?: string
    status?: 'in_use' | 'repairing' | 'sold'
    icon?: string
    sort?: number
  }) => request<{ id: string }>('POST', EP.admin.equipment, { data: input }),

  updateEquipment: (
    id: string,
    patch: Partial<{
      name: string
      category: ContentEquipment['category']
      brand: string
      status: 'in_use' | 'repairing' | 'sold'
      statusNote: string | null
      icon: string | null
      sort: number
    }>,
  ) => request<{ ok: boolean }>('PATCH', EP.admin.equipmentItem(id), { data: patch }),

  deleteEquipment: (id: string) => request<{ ok: boolean }>('DELETE', EP.admin.equipmentItem(id)),
  // ---- 客片 ----
  photos: () => request<Photo[]>('GET', EP.admin.photos),

  createPhoto: (input: { url: string; title: string; category?: string }) =>
    request<Photo>('POST', EP.admin.photos, { data: input }),

  deletePhoto: (id: string) => request<{ ok: boolean }>('DELETE', EP.admin.photo(id)),

  // ---- 券 ----
  coupons: () => request<{ available: Coupon[]; mine: Coupon[] }>('GET', EP.coupons),

  redeemCoupon: (code: string) =>
    request<Coupon>('POST', EP.couponRedeem, { data: { code } }),

  // ---- 上传 ----
  upload: uploadImage,
}

function withQuery(path: string, q: object): string {
  const parts = Object.entries(q as Record<string, unknown>)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
  return parts.length ? `${path}?${parts.join('&')}` : path
}
