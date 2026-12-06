import { EP } from './endpoints'
import { request, uploadImage } from './http'
import { getApiBase } from '@/lib/storage'
import type {
  CreateOrderInput,
  AdminCoupon,
  AuthResult,
  ContentBundle,
  ContentEquipment,
  ComicMedia,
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
  ScheduleTemplate,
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

  /** 手机号 + 密码登录；未设置密码的账号会拿到 401 BAD_CREDENTIALS */
  loginWithPassword: (phone: string, password: string) =>
    request<AuthResult>('POST', EP.auth.phonePassword, { data: { phone, password }, auth: false }),

  me: () => request<Me>('GET', EP.auth.me),

  /** 本人绑定/修改自己的收件邮箱；空字符串 = 清空 */
  updateMyEmail: (email: string) =>
    request<{ email: string | null }>('PUT', EP.meEmail, { data: { email } }),

  /** 本人改昵称（1–20 字），返回更新后的 me */
  updateProfile: (nickname: string) => request<Me>('PATCH', EP.meProfile, { data: { nickname } }),

  /** 本人设置/修改登录密码：第一次只传 newPassword，已设置过必须带 oldPassword */
  updatePassword: (input: { oldPassword?: string; newPassword: string }) =>
    request<{ ok: boolean; hasPassword: boolean }>('POST', EP.mePassword, { data: input }),

  health: () => request<{ ok: boolean; time: string }>('GET', EP.health, { auth: false }),

  // ---- 订单 ----
  adminOrders: (q: AdminOrderQuery = {}) =>
    request<Order[]>('GET', withQuery(EP.admin.orders, q)),

  order: (id: string) => request<Order>('GET', EP.order(id)),

  orderAction: (id: string, action: MerchantAction, payload?: Record<string, unknown>) =>
    request<Order>('PATCH', EP.admin.orderAction(id), { data: { action, ...payload } }),

  /** 一单的全部材料（计划、设备、文件、沟通） */
  orderFull: (id: string) => request<OrderFull>('GET', EP.admin.orderFull(id)),

  /** 确认交期：只传要改的日期；已有客户确认且日期变了，后端会清空 accepted_at */
  promiseOrder: (id: string, payload: { selectDeadline?: string; deliverDeadline?: string }) =>
    request<Order>('PATCH', EP.admin.promise(id), { data: payload }),

  /** 行程确认：只改勾选状态，幂等，可断网重发 */
  createOrder: (input: CreateOrderInput) =>
    request<{ id: string; orderNo?: string }>('POST', EP.admin.orders, { data: input }),

  checkEquipment: (id: string, items: Array<{ id: string; state: EquipCheck; note?: string }>) =>
    request<{ updated: number; missing: string[] }>('POST', EP.admin.equipmentCheck(id), {
      data: { items },
    }),

  /** 确保该单有一份「工作室方案」（同 kind 已存在时后端复用，不会覆盖设备） */
  setOrderPlan: (id: string, kind: 'studio_plan' | 'client_brief' = 'studio_plan') =>
    request<{ id: string }>('PUT', EP.admin.orderPlan(id), { data: { kind } }),

  /**
   * 覆盖保存「当天要携带的设备」清单（订单详情的编辑设备清单入口用）。
   * 注意后端 zod：planId 必须 26 字符且属于该订单；items[].equipmentId 必须 26 字符，
   * 内容库设备 id 是 eq-1 这种短 id，因此短 id 走 customLabel（后端按名字建行）。
   */
  setPlanEquipment: (
    id: string,
    planId: string,
    items: Array<{
      equipmentId?: string
      customLabel?: string
      role?: 'must' | 'optional' | 'spare'
      /** 携带件数 1–99，后端夹取；不传默认 1 */
      qty?: number
    }>,
  ) =>
    request<{ count: number }>('PUT', EP.admin.orderPlanEquipment(id), { data: { planId, items } }),

  // ---- 排期 ----
  adminSchedules: (month: string, photographer: Photographer) =>
    request<ScheduleDay[]>('GET', withQuery(EP.admin.schedules, { month, photographer })),

  /** 某天的手排时段（空数组 = 回落到「营业时间 + 套系时长」自动切分） */
  adminWindows: async (date: string, photographer: Photographer) => {
    // 后端 GET 返回的是 windows[].startTime/endTime（数据库列名），PUT 却只认 start/end。
    // 这里统一映射成客户端的 {start,end}，避免把返回原样回传导致 windows.0.start Required。
    const res = await request<{
      date: string
      photographer: Photographer
      windows: Array<{ start?: string; end?: string; startTime?: string; endTime?: string; capacity?: number | null }>
    }>('GET', withQuery(EP.admin.windows, { date, photographer }))
    return {
      date: res.date,
      photographer: res.photographer,
      windows: (res.windows ?? []).map<ScheduleWindow>((w) => ({
        start: w.start ?? w.startTime ?? '',
        end: w.end ?? w.endTime ?? '',
        capacity: w.capacity ?? undefined,
      })),
    }
  },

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

  /**
   * 当天地点（场照日专用，如"国家会展中心"）。
   * 2026-12-06：模板套用/手改都走这里，直接落库 schedule_days.location，而不是只回填界面。
   * 后端 PATCH /api/admin/schedule-days/:date 现在 kind 与 location 都可单独传。
   */
  setScheduleDayLocation: (date: string, photographer: Photographer, location: string | null) =>
    request<{ ok: boolean; location: string | null }>('PATCH', EP.admin.scheduleDayKind(date), {
      data: { photographer, location },
    }),

  // ---- 排期模板（带地点） ----
  scheduleTemplates: () => request<ScheduleTemplate[]>('GET', EP.admin.scheduleTemplates),

  createScheduleTemplate: (input: {
    name: string
    photographer?: Photographer | null
    location?: string | null
    windows: ScheduleWindow[]
  }) => request<ScheduleTemplate>('POST', EP.admin.scheduleTemplates, { data: input }),

  updateScheduleTemplate: (
    id: string,
    patch: {
      name?: string
      photographer?: Photographer | null
      location?: string | null
      windows?: ScheduleWindow[]
    },
  ) => request<ScheduleTemplate>('PATCH', EP.admin.scheduleTemplate(id), { data: patch }),

  deleteScheduleTemplate: (id: string) =>
    request<{ ok: boolean }>('DELETE', EP.admin.scheduleTemplate(id)),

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

  /** 保存工作室设置。后端对 policies 是合并写，只传改动的键也不会冲掉别的键。 */
  saveSettings: (patch: {
    businessHours?: Record<string, unknown>
    payment?: Record<string, unknown>
    policies?: Record<string, string>
  }) => request<{ ok: boolean }>('PUT', EP.admin.settings, { data: patch }),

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

  /**
   * 套餐价格/时长等（后端 zod 只认 camelCase：priceXiaqi/durationMin/bufferMin/retouchCount/perPerson/minGuests；
   * 曾经传 price_xiaqi 这类 snake_case 会被 zod strip，导致「价格永远改不了」）。
   */
  updatePackage: (
    id: string,
    patch: Partial<{
      name: string
      description: string
      price: number
      priceXiaqi: number | null
      duration: string
      durationMin: number
      bufferMin: number
      retouchCount: number | null
      perPerson: boolean
      minGuests: number
      active: boolean
      sort: number
    }>,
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
    request<{ id: string; media: ComicMedia[] }>('POST', EP.admin.comicMedia(id), { data: input }),

  /** 删除一张漫展宣传图（注意这条路径不带 /content，见 EP.admin.comicMediaItem） */
  deleteComicMedia: (id: string, mediaId: string) =>
    request<{ ok: boolean; media: ComicMedia[] }>('DELETE', EP.admin.comicMediaItem(id, mediaId)),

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
