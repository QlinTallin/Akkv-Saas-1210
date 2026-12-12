/**
 * 数据库行 → API 形状（camelCase）的唯一转换处。
 *
 * 为什么集中在一处：前端 `FastAPP_New/src/shared/types.ts` 是契约，
 * 数据库列名是下划线。如果每个路由自己手搓映射，迟早出现
 * "订单列表有字段、订单详情没有"这类幽灵 bug。
 *
 * 这里只做「改名 + 类型收拾」，不做业务计算（金额、状态在别处）。
 */
import { asBool, asJson, asNumber } from '../db'
import type { CustomerMessageView } from './orderMessages'
import { signedDownloadUrlForStoredUrl, viewUrlForStoredUrl } from './fileViews'

// ---------------------------------------------------------------- packages

export interface PackageRow {
  id: string
  name: string
  description: string
  price: number
  price_xiaqi: number | null
  duration: string
  tags: unknown
  service_type: 'zhengpian' | 'changzhao'
  headcount_band?: 'single' | 'double' | 'group'
  duration_min?: number
  buffer_min?: number
  retouch_count?: number | null
  selector?: 'workshop' | 'customer'
  /** 交期承诺：套系级 SLA 天数；NULL = 跟随 settings.policies 的工作室默认 */
  sla_select_days?: number | null
  sla_deliver_days?: number | null
  per_person: number
  min_guests: number
  active?: number
}

export interface ApiPackage {
  id: string
  name: string
  description: string
  price: number
  priceByPhotographer?: { qinglin?: number; xiaqi?: number }
  duration: string
  tags: string[]
  serviceType: 'zhengpian' | 'changzhao'
  headcountBand?: 'single' | 'double' | 'group'
  durationMin?: number
  bufferMin?: number
  retouchCount?: number
  selector?: 'workshop' | 'customer'
  /** 交期承诺：只有套系单独配了才下发，前端据此显示"套系 SLA" */
  slaSelectDays?: number
  slaDeliverDays?: number
  perPerson?: boolean
  minGuests?: number
}

export function mapPackage(row: PackageRow): ApiPackage {
  const out: ApiPackage = {
    id: row.id,
    name: row.name,
    description: row.description ?? '',
    price: asNumber(row.price),
    duration: row.duration ?? '',
    tags: asJson<string[]>(row.tags, []),
    serviceType: row.service_type,
  }
  // 只有真的存在差异价时才下发，避免前端出现"两人同价但显示 ¥238 / ¥238"
  if (row.price_xiaqi !== null && row.price_xiaqi !== undefined) {
    out.priceByPhotographer = { qinglin: asNumber(row.price), xiaqi: asNumber(row.price_xiaqi) }
  }
  if (row.per_person === 1) out.perPerson = true
  if (asNumber(row.min_guests) > 1) out.minGuests = asNumber(row.min_guests)
  // 004 新增的规格字段：colum 可能不存在（老库未迁移），所以都做存在性判断
  if (row.headcount_band) out.headcountBand = row.headcount_band
  if (row.duration_min !== undefined && row.duration_min !== null && row.duration_min > 0) {
    out.durationMin = asNumber(row.duration_min)
  }
  if (row.buffer_min !== undefined && row.buffer_min !== null) out.bufferMin = asNumber(row.buffer_min)
  if (row.retouch_count !== undefined && row.retouch_count !== null) {
    out.retouchCount = asNumber(row.retouch_count)
  }
  if (row.selector) out.selector = row.selector
  // 交期 SLA 是 005 新增列：老库未迁移时字段不存在，只有真的配了才下发
  if (row.sla_select_days !== undefined && row.sla_select_days !== null && row.sla_select_days > 0) {
    out.slaSelectDays = asNumber(row.sla_select_days)
  }
  if (row.sla_deliver_days !== undefined && row.sla_deliver_days !== null && row.sla_deliver_days > 0) {
    out.slaDeliverDays = asNumber(row.sla_deliver_days)
  }
  return out
}

// ---------------------------------------------------------------- photos

export interface PhotoRow {
  id: string
  url: string
  title: string
  category: string
  brand_id: string | null
  featured: number
  hero: number
  ratio: string | number | null
}

export interface ApiPhoto {
  id: string
  url: string
  title: string
  category: string
  brandId?: string
  featured?: boolean
  hero?: boolean
  ratio?: number
}

export function mapPhoto(row: PhotoRow): ApiPhoto {
  const out: ApiPhoto = {
    id: row.id,
    url: row.url,
    title: row.title ?? '',
    category: row.category ?? '',
  }
  if (row.brand_id) out.brandId = row.brand_id
  if (asBool(row.featured)) out.featured = true
  if (asBool(row.hero)) out.hero = true
  if (row.ratio !== null && row.ratio !== undefined) out.ratio = asNumber(row.ratio)
  return out
}

// ---------------------------------------------------------------- coupons

export interface CouponRow {
  id: string
  name: string
  type: 'amount' | 'percent'
  value: number
  min_amount: number
  valid_from: string
  valid_to: string
  target_type: 'zhengpian' | 'changzhao' | 'all'
  /** 1 = 券码券：不在列表里出现，只能输 code 兑换 */
  code_only?: number | null
  code?: string | null
  stock: number
  claimed: number
  active?: number
  /** listMine 里 JOIN 出来的字段 */
  uc_status?: string
  used_at?: string | null
}

export interface ApiCoupon {
  id: string
  name: string
  type: 'amount' | 'percent'
  value: number
  minAmount: number
  validFrom: string
  validTo: string
  targetType: 'zhengpian' | 'changzhao' | 'all'
  claimed?: boolean
  used?: boolean
}

export function mapCoupon(row: CouponRow, state: { claimed?: boolean; used?: boolean } = {}): ApiCoupon {
  const out: ApiCoupon = {
    id: row.id,
    name: row.name,
    type: row.type,
    value: asNumber(row.value),
    minAmount: asNumber(row.min_amount),
    validFrom: row.valid_from,
    validTo: row.valid_to,
    targetType: row.target_type,
  }
  if (state.claimed) out.claimed = true
  if (state.used) out.used = true
  return out
}

// ---------------------------------------------------------------- orders

export interface OrderRow {
  id: string
  order_no: string
  user_id: string
  photographer: string
  status: string
  service_type: string
  package_id: string
  package_name: string
  package_price: number
  guest_count: number
  total_amount: number
  deposit_amount: number
  balance_amount: number
  discount_amount: number
  paid_amount: number
  scheduled_date: string
  slot_start: string
  slot_end: string
  duration_min?: number
  buffer_min?: number
  location_type: string
  location_detail: string
  contact_name: string
  contact_phone: string
  contact_wechat: string | null
  coupon_id: string | null
  download_url: string | null
  site_map_url: string | null
  retouch_images: unknown
  note: string | null
  copy_folder?: string | null
  copied_at?: string | null
  started_at?: string | null
  /** 结束拍摄时刻（安卓端现场「结束拍摄」写入；拍摄时长基准，不含路程） */
  shoot_ended_at?: string | null
  delivered_at?: string | null
  select_opened_at?: string | null
  select_closed_at?: string | null
  revision_count?: number | null
  // 交期承诺 + 双向确认（005 加列；老库未迁移时字段不存在）
  select_deadline?: string | null
  deliver_deadline?: string | null
  promised_at?: string | null
  accepted_at?: string | null
  promise_change_at?: string | null
  created_at: string
  updated_at: string
}

export interface ApiOrder {
  id: string
  orderNo: string
  userId: string
  photographer: string
  status: string
  serviceType: string
  packageId: string
  packageName: string
  packagePrice: number
  guestCount: number
  totalAmount: number
  depositAmount: number
  balanceAmount: number
  discountAmount: number
  paidAmount: number
  scheduledDate: string
  slotStart: string
  slotEnd: string
  locationType: string
  locationDetail: string
  contactName: string
  contactPhone: string
  contactWechat?: string
  couponId?: string
  downloadUrl?: string
  siteMapUrl?: string
  retouchImages?: string[]
  note?: string
  copyFolder?: string
  copiedAt?: string
  startedAt?: string
  /** 结束拍摄时刻；shootMinutes = ceil(shootEndedAt - startedAt)，未结束为 null */
  shootEndedAt?: string
  shootMinutes?: number | null
  deliveredAt?: string
  selecting?: boolean
  revisionCount?: number
  /** 交期：两个截止日 + 商家/客户确认时刻 + 客户申请改期时刻（deadlineState 由路由层派生） */
  selectDeadline?: string
  deliverDeadline?: string
  promisedAt?: string
  acceptedAt?: string
  promiseChangeAt?: string
  /**
   * 订单留言（客户视角）。列表/详情由路由层填充，不在 mapOrder 里查库；
   * 后台 full 接口仍返回完整 messages（含 stage/sender 等）。
   */
  messages?: CustomerMessageView[]
  createdAt: string
  updatedAt: string
}

/**
 * 拍摄净时长（分钟，向上取整）：只算"到场打卡 → 结束拍摄"之间的时间，
 * 路程发生在打卡前/收工后，天然不计入（用户原话："路程时间不算拍摄时间"）。
 * 未打卡或未结束返回 null —— 前端据此显示"拍摄中"而不是瞎猜一个数。
 */
export function shootMinutesOf(startedAt?: string | null, endedAt?: string | null): number | null {
  const a = startedAt ? Date.parse(startedAt.includes('T') ? startedAt : startedAt.replace(' ', 'T')) : NaN
  const b = endedAt ? Date.parse(endedAt.includes('T') ? endedAt : endedAt.replace(' ', 'T')) : NaN
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null
  return Math.ceil((b - a) / 60000)
}

export function mapOrder(row: OrderRow): ApiOrder {
  const images = asJson<string[]>(row.retouch_images, [])
  return {
    id: row.id,
    orderNo: row.order_no,
    userId: row.user_id,
    photographer: row.photographer,
    status: row.status,
    serviceType: row.service_type,
    packageId: row.package_id,
    packageName: row.package_name,
    packagePrice: asNumber(row.package_price),
    guestCount: asNumber(row.guest_count),
    totalAmount: asNumber(row.total_amount),
    depositAmount: asNumber(row.deposit_amount),
    balanceAmount: asNumber(row.balance_amount),
    discountAmount: asNumber(row.discount_amount),
    paidAmount: asNumber(row.paid_amount),
    scheduledDate: row.scheduled_date,
    slotStart: row.slot_start,
    slotEnd: row.slot_end,
    ...(row.duration_min ? { durationMin: asNumber(row.duration_min) } : {}),
    ...(row.copy_folder ? { copyFolder: row.copy_folder } : {}),
    ...(row.copied_at ? { copiedAt: row.copied_at } : {}),
    ...(row.started_at ? { startedAt: row.started_at } : {}),
    ...(row.shoot_ended_at ? { shootEndedAt: row.shoot_ended_at } : {}),
    shootMinutes: shootMinutesOf(row.started_at, row.shoot_ended_at),
    ...(row.delivered_at ? { deliveredAt: row.delivered_at } : {}),
    ...(row.select_opened_at && !row.select_closed_at ? { selecting: true } : {}),
    revisionCount: asNumber(row.revision_count ?? 0),
    ...(row.select_deadline ? { selectDeadline: row.select_deadline } : {}),
    ...(row.deliver_deadline ? { deliverDeadline: row.deliver_deadline } : {}),
    ...(row.promised_at ? { promisedAt: row.promised_at } : {}),
    ...(row.accepted_at ? { acceptedAt: row.accepted_at } : {}),
    ...(row.promise_change_at ? { promiseChangeAt: row.promise_change_at } : {}),
    ...(row.buffer_min ? { bufferMin: asNumber(row.buffer_min) } : {}),
    locationType: row.location_type,
    locationDetail: row.location_detail ?? '',
    contactName: row.contact_name,
    contactPhone: row.contact_phone,
    ...(row.contact_wechat ? { contactWechat: row.contact_wechat } : {}),
    ...(row.coupon_id ? { couponId: row.coupon_id } : {}),
    // 交付链接：库里存原件地址，返回给客户端时换成 10 分钟签名地址（原图直链已不再公开）
    ...(row.download_url ? { downloadUrl: signedDownloadUrlForStoredUrl(row.download_url) } : {}),
    ...(row.site_map_url ? { siteMapUrl: row.site_map_url } : {}),
    // 试修图：客户端只拿得到服务端水印版，原图必须走鉴权
    ...(images.length ? { retouchImages: images.map(viewUrlForStoredUrl) } : {}),
    ...(row.note ? { note: row.note } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
}

// ---------------------------------------------------------------- schedules

export interface ScheduleDayRow {
  date: string
  photographer: string
  mode: 'zhengpian' | 'changzhao' | null
  /** 日型：正片日 / 场照日 / 未指定（null）。决定当天能约哪类套系 */
  kind: 'zhengpian' | 'changzhao' | null
  status: 'open' | 'full' | 'rest'
  location: string | null
}

export interface ScheduleSlotRow {
  id: string
  date: string
  photographer: string
  start_time: string
  end_time: string
  capacity: number
  booked: number
}

export interface ApiScheduleDay {
  date: string
  photographer: string
  mode: 'zhengpian' | 'changzhao' | null
  /** 日型：正片日 / 场照日 / 未指定（null） */
  kind: 'zhengpian' | 'changzhao' | null
  status: 'open' | 'full' | 'rest'
  location?: string
  slots: { id: string; start: string; end: string; capacity: number; booked: number }[]
}

export function mapScheduleDay(day: ScheduleDayRow, allSlots: ScheduleSlotRow[]): ApiScheduleDay {
  const out: ApiScheduleDay = {
    date: day.date,
    photographer: day.photographer,
    mode: day.mode,
    kind: day.kind,
    status: day.status,
    slots: allSlots
      .filter((s) => s.date === day.date)
      .sort((a, b) => a.start_time.localeCompare(b.start_time))
      .map((s) => ({
        id: s.id,
        start: s.start_time,
        end: s.end_time,
        capacity: asNumber(s.capacity),
        booked: asNumber(s.booked),
      })),
  }
  if (day.location) out.location = day.location
  return out
}
