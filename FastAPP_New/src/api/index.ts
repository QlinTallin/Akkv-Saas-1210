import type {
  AuthResult,
  Coupon,
  CouponCode,
  CreateOrderInput,
  DayDetail,
  Order,
  OrderFile,
  OrderMessage,
  OrderReference,
  OrderSelection,
  OrderStatus,
  PayParams,
  Photo,
  QuoteInput,
  QuoteResult,
  ScheduleDay,
  SiteContent,
  User,
} from '@/shared/types'
import { EP } from './endpoints'
import { withPreviewDraft } from '@/lib/preview'
import { request } from './http'

/** 领域 API —— 页面只调这些函数，永远不直接写 URL */
export const api = {
  // ---------- 认证 ----------
  wechatLogin: (code: string) => request<AuthResult>('POST', EP.auth.wechatLogin, { data: { code }, auth: false }),

  sendPhoneCode: (phone: string) =>
    request<{ sent: boolean; devCode?: string }>('POST', EP.auth.phoneCode, { data: { phone }, auth: false }),

  phoneLogin: (phone: string, code: string) =>
    request<AuthResult>('POST', EP.auth.phoneLogin, { data: { phone, code }, auth: false }),

  guestLogin: () => request<AuthResult>('POST', EP.auth.guest, { auth: false }),

  me: () => request<User>('GET', EP.auth.me),

  // ---------- 站点内容 ----------
  // 注意：H5 预览模式（后台 iframe 走 /api/preview/page?code=...）的草稿覆盖
  // 由服务端 /api/site 根据短效 x-preview-token 头完成，前端不再读 ?pt= 的 JWT。
  site: async () => withPreviewDraft(await request<SiteContent>('GET', EP.site, { auth: false })),

  /** 报价：金额（尤其定金）一律以服务端为准，前端不再自己算 */
  quote: (input: QuoteInput) => request<QuoteResult>('POST', EP.siteQuote, { data: input }),

  // ---------- 排期 ----------
  schedules: (month: string, photographer: string) =>
    request<ScheduleDay[]>('GET', EP.schedules, { query: { month, photographer }, auth: false }),

  /** 某天某摄影师在某个套系时长下的可用时段（时段依赖套系，故必须带 packageId） */
  schedulesDay: (date: string, photographer: string, packageId: string) =>
    request<DayDetail>('GET', EP.scheduleDay, { query: { date, photographer, packageId }, auth: false }),

  // ---------- 优惠券 ----------
  coupons: () => request<{ available: Coupon[]; mine: Coupon[] }>('GET', EP.coupons),

  claimCoupon: (id: string) => request<{ available: Coupon[]; mine: Coupon[] }>('POST', EP.couponClaim(id)),

  redeemCoupon: (code: string) =>
    request<CouponCode>('POST', EP.couponRedeem, { data: { code } }),

  // ---------- 订单 ----------
  orders: (status?: OrderStatus) => request<Order[]>('GET', EP.orders, { query: { status } }),

  order: (id: string) => request<Order>('GET', EP.order(id)),

  createOrder: (input: CreateOrderInput) => request<Order>('POST', EP.orders, { data: input }),

  pay: (id: string, stage: 'deposit' | 'balance') =>
    request<PayParams>('POST', EP.orderPay(id), { data: { stage } }),

  updateOrder: (id: string, patch: Partial<Order>) =>
    request<Order>('PATCH', EP.order(id), { data: patch }),

  confirmRetouch: (id: string) => request<Order>('POST', EP.orderRetouchConfirm(id)),

  /** 客户确认接受交期：写 accepted_at，日志 promise_accepted */
  acceptPromise: (id: string) => request<Order>('POST', EP.orderAcceptPromise(id)),

  /** 客户申请改期：note 进 order_messages（sender customer），订单标记 promise_change_at */
  requestPromiseChange: (id: string, note: string) =>
    request<Order>('POST', EP.orderRequestChange(id), { data: { note } }),

  /** 客户给工作室留言（小程序「与工作室沟通」），后端按订单当前状态自动归 stage */
  sendOrderMessage: (id: string, body: string) =>
    request<OrderMessage>('POST', EP.orderMessages(id), { data: { body } }),

  /** 选图页：待选图（kind=preview）+ 已提交的选择结果 */
  orderSelections: (id: string) =>
    request<{ files: OrderFile[]; selections: OrderSelection[] }>('GET', EP.orderSelections(id)),

  /** 提交选图：picked = 选中的 fileName（与 LrC 本地文件名一致）；不推进订单状态 */
  submitSelections: (id: string, picked: string[]) =>
    request<{ files: OrderFile[]; selections: OrderSelection[]; submitted: number }>('POST', EP.orderSelect(id), {
      data: { picked },
    }),

  /** 拍摄参考列表（后端并行开发中；404 说明还没上线，调用方要兜住） */
  // 后端契约（并行开发中）：GET 返回 { files: [{ id, url, createdAt, by }], notes: [...] }；
  // 这里不写死形状，OrderReferences.normalizeReferences 做容错，接口字段微调不用改这里。
  orderReferences: (id: string) =>
    request<{ files?: unknown; notes?: unknown; references?: OrderReference[] }>('GET', EP.orderReferences(id)),

  /** 客户提交拍摄参考：先 uploadFile 拿到 url，再一次性提交多图 + 一句想法 */
  addOrderReferences: (id: string, input: { urls: string[]; note?: string }) =>
    request<{ files?: unknown; notes?: unknown; references?: OrderReference[] }>('POST', EP.orderReferences(id), {
      data: input,
    }),

  /** 绑定手机号：必须带短信验证码（后端 5 分钟有效 / 一次性 / 错 5 次锁 10 分钟） */
  bindPhone: (phone: string, code: string) =>
    request<User>('POST', EP.bindPhone, { data: { phone, code } }),

  sendFeedback: (input: { type: string; content: string; contact?: string }) =>
    request<{ ok: boolean }>('POST', EP.feedback, { data: input }),

  // ---------- 商家端 ----------
  adminOrders: (params: { date?: string; status?: OrderStatus }) =>
    request<Order[]>('GET', EP.admin.orders, { query: params }),

  adminOrderAction: (id: string, action: string, payload: Record<string, unknown> = {}) =>
    request<Order>('PATCH', EP.admin.orderAction(id), { data: { action, ...payload } }),

  adminSchedules: (month: string, photographer: string) =>
    request<ScheduleDay[]>('GET', EP.admin.schedules, { query: { month, photographer } }),

  adminPhotos: () => request<Photo[]>('GET', EP.admin.photos),

  adminCreatePhoto: (input: Pick<Photo, 'url' | 'title' | 'category'>) =>
    request<Photo>('POST', EP.admin.photos, { data: input }),

  adminDeletePhoto: (id: string) => request<{ ok: boolean }>('DELETE', EP.admin.photo(id)),
}
