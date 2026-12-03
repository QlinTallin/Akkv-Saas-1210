/**
 * 后端接口表 —— 商家端唯一对照。改接口先改这里，再改 `api/index.ts`。
 * 与 FastAPP_New/src/api/endpoints.ts 保持同名，方便两端一起查。
 */
export const EP = {
  auth: {
    phoneCode: '/api/auth/phone-code',
    phoneLogin: '/api/auth/phone-login',
    me: '/api/auth/me',
  },
  site: '/api/site',
  health: '/api/site/health',
  schedules: '/api/schedules',
  orders: '/api/orders',
  order: (id: string) => `/api/orders/${id}`,
  admin: {
    orders: '/api/admin/orders',
    orderAction: (id: string) => `/api/admin/orders/${id}`,
    schedules: '/api/admin/schedules',
    photos: '/api/admin/photos',
    photo: (id: string) => `/api/admin/photos/${id}`,
    orderFull: (id: string) => `/api/admin/orders/${id}/full`,
    equipmentCheck: (id: string) => `/api/admin/orders/${id}/equipment-check`,
  },
  coupons: '/api/coupons',
  couponRedeem: '/api/coupons/redeem',
  upload: '/api/upload',
} as const
