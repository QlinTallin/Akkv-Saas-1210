/**
 * 后端接口表 —— 商家端唯一对照。改接口先改这里，再改 `api/index.ts`。
 * 与 FastAPP_New/src/api/endpoints.ts 保持同名，方便两端一起查。
 */
export const EP = {
  auth: {
    phoneCode: '/api/auth/phone-code',
    phoneLogin: '/api/auth/phone-login',
    /** 手机号 + 密码登录（与验证码登录并存，需先在「我的」里设置过密码） */
    phonePassword: '/api/auth/phone-password',
    me: '/api/auth/me',
  },
  /** 本人改自己的收件邮箱（新订单通知地址） */
  meEmail: '/api/me/email',
  /** 本人改昵称 */
  meProfile: '/api/me/profile',
  /** 本人设置 / 修改登录密码 */
  mePassword: '/api/me/password',
  site: '/api/site',
  health: '/api/site/health',
  schedules: '/api/schedules',
  orders: '/api/orders',
  order: (id: string) => `/api/orders/${id}`,
  admin: {
    orders: '/api/admin/orders',
    orderAction: (id: string) => `/api/admin/orders/${id}`,
    /** 确认/改交期（店长与摄影师都能改） */
    promise: (id: string) => `/api/admin/orders/${id}/promise`,
    schedules: '/api/admin/schedules',
    photos: '/api/admin/photos',
    photo: (id: string) => `/api/admin/photos/${id}`,
    orderFull: (id: string) => `/api/admin/orders/${id}/full`,
    equipmentCheck: (id: string) => `/api/admin/orders/${id}/equipment-check`,
    orderFiles: (id: string) => `/api/admin/orders/${id}/files`,
    orderFile: (id: string, fileId: string) => `/api/admin/orders/${id}/files/${fileId}`,
    orderMessages: (id: string) => `/api/admin/orders/${id}/messages`,
    orderFinalize: (id: string) => `/api/admin/orders/${id}/finalize`,
    orderPlan: (id: string) => `/api/admin/orders/${id}/plan`,
    orderPlanEquipment: (id: string) => `/api/admin/orders/${id}/plan/equipment`,
    orderExport: (id: string) => `/api/admin/orders/${id}/export`,
    windows: '/api/admin/windows',
    scheduleDay: '/api/admin/schedule-day',
    scheduleDayKind: (date: string) => `/api/admin/schedule-days/${date}`,
    scheduleTemplates: '/api/admin/schedule-templates',
    scheduleTemplate: (id: string) => `/api/admin/schedule-templates/${id}`,
    settings: '/api/admin/settings',
    coupons: '/api/admin/coupons',
    coupon: (id: string) => `/api/admin/coupons/${id}`,
    couponCodes: (id: string) => `/api/admin/coupons/${id}/codes`,
    couponGrant: (id: string) => `/api/admin/coupons/${id}/grant`,
    content: '/api/admin/content',
    contentPackage: (id: string) => `/api/admin/content/packages/${id}`,
    comicCons: '/api/admin/content/comic-cons',
    comicCon: (id: string) => `/api/admin/content/comic-cons/${id}`,
    comicMedia: (id: string) => `/api/admin/comic-cons/${id}/media`,
    comicMediaItem: (id: string, mediaId: string) => `/api/admin/comic-cons/${id}/media/${mediaId}`,
    contentPhoto: (id: string) => `/api/admin/content/photos/${id}`,
    equipment: '/api/admin/content/equipment',
    equipmentItem: (id: string) => `/api/admin/content/equipment/${id}`,
    stats: '/api/admin/stats',
  },
  coupons: '/api/coupons',
  couponRedeem: '/api/coupons/redeem',
  upload: '/api/upload',
} as const
