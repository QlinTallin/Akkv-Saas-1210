/**
 * 后端接口清单 —— 前后端唯一的对照表。
 * 后端实现时按这张表建路由；改接口先改这里，前端类型才会跟着报错。
 */
export const EP = {
  auth: {
    wechatLogin: '/api/auth/wechat-login',
    phoneCode: '/api/auth/phone-code',
    phoneLogin: '/api/auth/phone-login',
    guest: '/api/auth/guest',
    me: '/api/auth/me',
  },
  site: '/api/site',
  /** 报价：body { packageId, photographer, guestCount, couponId? }，返回定金/应付/优惠 */
  siteQuote: '/api/site/quote',
  schedules: '/api/schedules',
  scheduleDay: '/api/schedules/day',
  coupons: '/api/coupons',
  couponClaim: (id: string) => `/api/coupons/${id}/claim`,
  couponRedeem: '/api/coupons/redeem',
  orders: '/api/orders',
  order: (id: string) => `/api/orders/${id}`,
  orderPay: (id: string) => `/api/orders/${id}/pay`,
  orderRetouchConfirm: (id: string) => `/api/orders/${id}/retouch-confirm`,
  /** 客户确认接受交期（未承诺时后端 409 NOT_PROMISED） */
  orderAcceptPromise: (id: string) => `/api/orders/${id}/accept-promise`,
  /** 客户申请改期：body { note }，写进 order_messages 并标记 promise_change_at */
  orderRequestChange: (id: string) => `/api/orders/${id}/request-change`,
  /** 客户给工作室留言（小程序「与工作室沟通」）：body { body }，1–1000 字 */
  orderMessages: (id: string) => `/api/orders/${id}/messages`,
  /** 选图页数据：GET 返回 { files: 待选图, selections: 已提交的选择 } */
  orderSelections: (id: string) => `/api/orders/${id}/selections`,
  /** 提交选图（只写 order_selections，不推进订单状态）：body { picked: fileName[] } */
  orderSelect: (id: string) => `/api/orders/${id}/select`,
  /** 拍摄参考：GET 列表 / POST { urls, note }（后端并行开发中，404 时前端降级提示） */
  orderReferences: (id: string) => `/api/orders/${id}/references`,
  bindPhone: '/api/bind-phone',
  feedback: '/api/feedback',
  admin: {
    orders: '/api/admin/orders',
    orderAction: (id: string) => `/api/admin/orders/${id}`,
    schedules: '/api/admin/schedules',
    photos: '/api/admin/photos',
    photo: (id: string) => `/api/admin/photos/${id}`,
  },
  upload: '/api/upload',
} as const
