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
  schedules: '/api/schedules',
  scheduleDay: '/api/schedules/day',
  coupons: '/api/coupons',
  couponClaim: (id: string) => `/api/coupons/${id}/claim`,
  couponRedeem: '/api/coupons/redeem',
  orders: '/api/orders',
  order: (id: string) => `/api/orders/${id}`,
  orderPay: (id: string) => `/api/orders/${id}/pay`,
  orderRetouchConfirm: (id: string) => `/api/orders/${id}/retouch-confirm`,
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
