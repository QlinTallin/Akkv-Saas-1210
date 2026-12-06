import { DEPOSIT_RATE, MIN_DEPOSIT_CENTS } from './pricing'
import type {
  ComicConStatus,
  DayStatus,
  LocationType,
  OrderStatus,
  Photographer,
  ServiceType,
  SiteConfig,
} from './types'

/** 星期表头（与 date 工具放在一起，这里只做再导出，方便页面从一处引入） */
export { WEEKDAY_HEADERS } from './format'

/** 摄影师：业务上固定两位，顺序即展示顺序 */
export const PHOTOGRAPHERS: { value: Photographer; label: string }[] = [
  { value: 'qinglin', label: '青麟' },
  { value: 'xiaqi', label: '夏七' },
]

export const PHOTOGRAPHER_LABEL: Record<Photographer, string> = {
  qinglin: '青麟',
  xiaqi: '夏七',
}

export const SERVICE_TYPE_LABEL: Record<ServiceType, string> = {
  zhengpian: '正片',
  changzhao: '场照',
}

export const LOCATION_TYPE_LABEL: Record<LocationType, string> = {
  outdoor: '外拍地点',
  comic_con: '漫展现场',
}

/** 八态元信息：文案 + 主题色（tone 决定 StatusTag / 状态卡的配色） */
export const ORDER_STATUS_META: Record<
  OrderStatus,
  { label: string; short: string; tone: 'info' | 'primary' | 'warning' | 'success' | 'muted'; step: number }
> = {
  pending_deposit: { label: '待支付定金', short: '待付定金', tone: 'warning', step: 1 },
  waiting_shoot: { label: '已付定金 · 待拍摄', short: '待拍摄', tone: 'primary', step: 2 },
  copying: { label: '拍摄完成 · 正在拷贝', short: '待拷贝', tone: 'info', step: 3 },
  copied: { label: '已拷贝 · 准备选图', short: '拷贝完成', tone: 'info', step: 4 },
  selecting: { label: '可以选图了 · 选好我们开始精修', short: '选图中', tone: 'primary', step: 5 },
  retouch_review: { label: '试修已出 · 待确认', short: '待确认试修', tone: 'info', step: 6 },
  pending_balance: { label: '待支付尾款', short: '待付尾款', tone: 'warning', step: 7 },
  delivered: { label: '已完成交付', short: '已交付', tone: 'success', step: 8 },
  cancelled: { label: '已取消', short: '已取消', tone: 'muted', step: 0 },
}

export const ORDER_STATUS_ORDER: OrderStatus[] = [
  'pending_deposit',
  'waiting_shoot',
  'copying',
  'copied',
  'selecting',
  'retouch_review',
  'pending_balance',
  'delivered',
]

/** 后台筛选用的六态列表（含"全部"由页面自己加） */
export const ORDER_STATUS_FILTERS = ORDER_STATUS_ORDER.map(s => ({
  value: s,
  label: ORDER_STATUS_META[s].short,
}))

export const COMIC_STATUS_META: Record<ComicConStatus, { label: string; icon: string; cls: string }> = {
  upcoming: { label: '待开始', icon: 'i-mdi-clock-outline', cls: 'bg-background/90 text-primary' },
  ongoing: { label: '进行中', icon: 'i-mdi-play-circle-outline', cls: 'bg-primary text-primary-foreground' },
  ended: { label: '已结束', icon: 'i-mdi-flag-checkered', cls: 'bg-background/80 text-muted-foreground' },
}

export const DAY_STATUS_META: Record<DayStatus, { label: string; dot: string; text: string }> = {
  open: { label: '可预约', dot: 'bg-primary', text: 'text-primary' },
  full: { label: '已满', dot: 'bg-destructive', text: 'text-destructive' },
  rest: { label: '休息', dot: 'bg-muted-foreground/40', text: 'text-muted-foreground' },
}

/** 客片分类（后端 `config.categories` 的兜底值） */
export const PHOTO_CATEGORIES: { value: string; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'qinglin', label: '青麟' },
  { value: 'xiaqi', label: '夏七' },
  { value: 'comic', label: '漫展场照' },
  { value: 'cos', label: 'COS 正片' },
]

/**
 * 运营配置的兜底值。
 * 页面在 /api/site 返回前、或后端还是老版本时用它，保证不会白屏；
 * 一旦 site.config 到达就以服务端为准。
 */
export const DEFAULT_CONFIG: SiteConfig = {
  photographers: PHOTOGRAPHERS.map((p) => ({ value: p.value, label: p.label, active: true })),
  payment: { depositRate: DEPOSIT_RATE, minDepositCents: MIN_DEPOSIT_CENTS, onlineEnabled: true },
  businessHours: {
    opensAt: '10:00',
    closesAt: '19:00',
    defaultDurationMin: 120,
    defaultBufferMin: 30,
    minSellableMin: 30,
    closedWeekdays: [1],
  },
  categories: PHOTO_CATEGORIES,
}

export const EQUIPMENT_CATEGORY: Record<string, { label: string; icon: string }> = {
  body: { label: '全画幅机身', icon: 'i-mdi-camera' },
  lens: { label: '大光圈镜头', icon: 'i-mdi-camera-iris' },
  light: { label: '专业外拍灯', icon: 'i-mdi-flash' },
  gear: { label: '辅助设备', icon: 'i-mdi-drone' },
}

export const COUPON_TYPE_LABEL = {
  amount: '立减',
  percent: '折扣',
} as const

/** 小程序本地存储 key（集中管理，避免各页写错字符串） */
export const STORAGE_KEYS = {
  token: 'fastapp_token',
  user: 'fastapp_user',
  preselectDate: 'fastapp_preselect_date',
  preselectPackage: 'fastapp_preselect_package',
  preselectCategory: 'fastapp_preselect_category',
  /** 游客去绑手机号前暂存的预约草稿（见 lib/booking-draft.ts） */
  bookingDraft: 'fastapp_booking_draft',
  privacyAccepted: 'fastapp_privacy_accepted',
  /**
   * 订单留言"已读到哪一条"：实际 key 是 `qtna.msgread.<orderId>`。
   * 存的是最新已读消息的 createdAt（服务端时间），不用本地 Date.now()，避免手机时钟偏了漏红点。
   */
  msgReadPrefix: 'qtna.msgread.',
} as const
