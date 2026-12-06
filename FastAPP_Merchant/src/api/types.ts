import type { OrderStatus } from '@/lib/order-status'

export type Photographer = 'qinglin' | 'xiaqi'
export type ServiceType = 'zhengpian' | 'changzhao'
export type LocationType = 'outdoor' | 'studio' | 'comic'

/** 交期派生状态（后端 deadlineStateOf 算好返回，前端不写库、不重算优先级） */
export type DeadlineState = 'none' | 'promised' | 'accepted' | 'overdue' | 'change_requested'

/** 与后端 mapOrder 对齐（金额全部是「分」） */
export interface Order {
  id: string
  orderNo: string
  photographer: Photographer
  serviceType: ServiceType
  packageId: string
  packageName: string
  guestCount: number
  scheduledDate: string
  slotStart: string
  slotEnd: string
  locationType: LocationType
  locationDetail: string
  contactName: string
  contactPhone: string
  contactWechat?: string
  packagePrice: number
  totalAmount: number
  discountAmount: number
  depositAmount: number
  balanceAmount: number
  paidAmount: number
  status: OrderStatus
  /** 到场打卡时间（PATCH admin/orders/:id action=start_shoot 时后端写入；没打卡就没有这个字段） */
  startedAt?: string
  /** 拷卡完成时间（action=copy_done 时后端写入；没拷卡就没有这个字段，订单详情用它算最终拍摄时长） */
  copiedAt?: string
  /** 结束拍摄时间（action=end_shoot 时后端写入；结束态不再计时，路程时间不计入） */
  shootEndedAt?: string
  /** 后端算好的净拍摄分钟数（end_shoot 时收口，已经扣掉路程；老订单可能没有） */
  shootMinutes?: number
  /** 交期：选图截止 / 交付截止（下单时按「套餐值 ?? 工作室默认」自动算） */
  selectDeadline?: string | null
  deliverDeadline?: string | null
  /** 摄影确认交期的时刻 */
  promisedAt?: string | null
  /** 客户确认接受的时刻；改期后会被清空 */
  acceptedAt?: string | null
  /** 客户申请改期的时刻 */
  promiseChangeAt?: string | null
  /** 后端算好的派生状态，未承诺时是 none */
  deadlineState?: DeadlineState
  retouchImages?: string[]
  downloadUrl?: string
  note?: string
  createdAt: string
}

export interface Me {
  id: string
  nickname: string
  phone: string
  role: 'admin' | 'photographer' | 'customer'
  photographer?: Photographer
  /** 收件邮箱：新订单通知发到这里；null/undefined = 没绑 */
  email?: string | null
  /** 是否设置过登录密码；true 时改密码要带原密码 */
  hasPassword?: boolean
}

export interface AuthResult {
  token: string
  user: Me
}

export interface Slot {
  start: string
  end: string
  capacity: number
  booked: number
  status: 'open' | 'full'
}

export interface ScheduleDay {
  date: string
  weekday?: number
  photographer?: Photographer
  status: 'open' | 'rest' | 'full'
  /** 当天业务类型（正片日 / 场照日），null = 未指定 */
  kind?: ServiceType | null
  /** 漫展自动带出的场照模式 */
  mode?: ServiceType | null
  slots: Slot[]
  comicConId?: string
  location?: string
  /** 剩余可约分钟数与当天总分钟数（后端按月接口直接给） */
  remainMin?: number
  capacityMin?: number
}

export interface Photo {
  id: string
  url: string
  title: string
  category?: string
  brandId?: string
}

export interface Coupon {
  id: string
  title: string
  type: 'amount' | 'percent'
  value: number
  minAmount: number
  expiresAt?: string
  claimed?: boolean
  used?: boolean
}

export interface PayParams {
  timeStamp: string
  nonceStr: string
  package: string
  signType: 'RSA' | 'MD5'
  paySign: string
}

/* ---------- 计划与设备（行程确认用） ---------- */

export type EquipRole = 'must' | 'optional' | 'spare'
export type EquipCheck = 'none' | 'packed' | 'on_site' | 'missing'

export interface PlanEquipment {
  id: string
  plan_id: string
  equipment_id: string | null
  custom_label: string | null
  role: EquipRole
  /** 携带件数（同一型号可能带多件；后端 1–99） */
  qty: number
  check_state: EquipCheck
  check_note: string | null
  checked_at: string | null
  name: string
  category: string | null
  brand: string | null
}

export interface OrderPlan {
  id: string
  kind: 'client_brief' | 'studio_plan'
  status: 'draft' | 'sent' | 'approved' | 'rejected'
  note: string | null
  pdf_url: string | null
  sent_at: string | null
  approved_at: string | null
  created_at: string
}

export interface OrderFile {
  id: string
  kind: string
  name: string
  url: string
  size: number
  created_at: string
}

export interface OrderMessage {
  id: string
  stage: string
  sender: 'customer' | 'studio'
  body: string
  created_at: string
}

export interface OrderFull {
  order: Order
  customer: { nickname: string; phone: string | null }
  files: OrderFile[]
  messages: Array<{ id: string; stage: string; sender: 'customer' | 'studio'; body: string; created_at: string }>
  plans: OrderPlan[]
  equipment: PlanEquipment[]
  logs: Array<{ id: string; action: string; created_at: string }>
}

/* ---------- 排期手排时段（原版档期管理的「添加排期」） ---------- */

export interface ScheduleWindow {
  start: string
  end: string
  capacity?: number
}

/** 排期模板（后端 schedule_templates；2026-12-06 起带 location） */
export interface ScheduleTemplate {
  id: string
  name: string
  photographer: string | null
  windows: ScheduleWindow[]
  location: string | null
  sort: number
}

/* ---------- 营销：优惠券（后端 adminCoupons.ts 原样对齐） ---------- */

export interface AdminCoupon {
  id: string
  name: string
  type: 'amount' | 'percent'
  value: number
  minAmount: number
  validFrom: string
  validTo: string
  targetType: 'zhengpian' | 'changzhao' | 'all'
  stock: number
  claimed: number
  used: number
  active: boolean
  codeOnly: boolean
  code: string | null
  codes: { total: number; unused: number }
}

export interface CouponCode {
  code: string
  status: string
  used_at: string | null
}

export interface CreateCouponInput {
  name: string
  type: 'amount' | 'percent'
  value: number
  minAmount?: number
  validFrom: string
  validTo: string
  targetType?: 'zhengpian' | 'changzhao' | 'all'
  stock?: number
  codeOnly?: boolean
  code?: string
}

/* ---------- 内容（客片 / 套餐 / 漫展 / 设备台账，后端 adminContent.ts 原样） ---------- */

export interface ContentPackage {
  id: string
  name: string
  /** 后端 packages 表真实字段，枚举 zhengpian/changzhao；kind 是老字段，接口不返回。 */
  service_type?: ServiceType
  kind?: string
  description?: string | null
  price: number
  price_xiaqi?: number | null
  duration?: string | null
  duration_min?: number | null
  buffer_min?: number | null
  retouch_count?: number | null
  per_person?: number
  min_guests?: number
  active?: number
  sort?: number
}

export interface ContentEquipment {
  id: string
  name: string
  category: 'body' | 'lens' | 'light' | 'gear'
  status?: string
  status_note?: string | null
  brand?: string | null
  icon?: string | null
  sort?: number
}

export interface ComicMedia {
  id: string
  con_id: string
  url: string
  kind: 'poster' | 'banner'
  sort: number
  created_at: string
}

export interface ComicCon {
  id: string
  name: string
  cover_url: string
  start_date: string
  end_date: string
  location: string
  description?: string | null
  sort: number
  media: ComicMedia[]
}

/** 内容后台的原始客片行（featured/hero/sort 是数字） */
export interface ContentPhoto {
  id: string
  url: string
  title: string
  category: string
  brand_id: string | null
  featured: number | null
  hero: number | null
  ratio: number | null
  sort: number
}

export interface ContentBundle {
  packages: ContentPackage[]
  comicCons: ComicCon[]
  notices: Array<Record<string, unknown>>
  equipment: ContentEquipment[]
  partners: Array<Record<string, unknown>>
  photos: ContentPhoto[]
  texts: Record<string, string>
  studio: {
    name: string
    enName: string
    tagline: string
    intro: string
    mode: string
    phone: string
    wechat: string
    email: string
    foundedYear: number
    families: number
    rating: number
  }
}

/** 商家手工建单（电话单/到店单/补录），字段与 POST /api/admin/orders 的 MANUAL_BODY 一致 */
export interface CreateOrderInput {
  photographer: Photographer
  date: string
  slotStart: string
  packageId?: string
  serviceType?: ServiceType
  guestCount?: number
  contactName?: string
  contactPhone?: string
  locationType?: 'outdoor' | 'comic_con'
  locationDetail?: string
  note?: string
  status?: Exclude<OrderStatus, 'cancelled'>
  paidAmount?: number
}
