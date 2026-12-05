import { EP } from './endpoints'
import { request, uploadImage } from './http'
import type {
  AuthResult,
  Coupon,
  EquipCheck,
  Me,
  Order,
  OrderFull,
  Photo,
  Photographer,
  ScheduleDay,
} from './types'
import type { MerchantAction } from '@/lib/order-status'

export interface AdminOrderQuery {
  date?: string
  status?: string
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
  checkEquipment: (id: string, items: Array<{ id: string; state: EquipCheck; note?: string }>) =>
    request<{ updated: number; missing: string[] }>('POST', EP.admin.equipmentCheck(id), {
      data: { items },
    }),

  // ---- 排期 ----
  adminSchedules: (month: string, photographer: Photographer) =>
    request<ScheduleDay[]>('GET', withQuery(EP.admin.schedules, { month, photographer })),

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
