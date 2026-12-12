/**
 * 唯一的数据入口：后台所有页面只调这里的方法，不自己拼 URL / 不自己管 token。
 *
 * 与小程序、安卓端共用同一套 /api（契约见 FastAPP_Server/README.md）。
 * 开发期 BASE 为空 → 走 vite proxy；上线后设 VITE_API_BASE=https://api.example.com。
 */

import type { DeadlineState } from './deadline'

const BASE: string = import.meta.env.VITE_API_BASE ?? ''

/**
 * H5 预览的宿主地址（小程序 iframe 的绝对地址）。
 * 开发期 console 走 vite proxy，值只能相对，所以 iframe 必须显式拿到后端源站。
 */
export const PREVIEW_BASE: string =
  (import.meta.env.VITE_PREVIEW_BASE as string | undefined) ?? (BASE || 'http://192.168.100.249:3000')

const TOKEN_KEY = 'fastapp.console.token'

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? ''
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token)
  else localStorage.removeItem(TOKEN_KEY)
}

export class ApiError extends Error {
  status: number
  code?: string

  constructor(status: number, message: string, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

type Query = Record<string, string | number | boolean | undefined | null>

function buildUrl(path: string, query?: Query): string {
  const url = new URL(`${BASE}${path}`, window.location.origin)
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
    }
  }
  return url.pathname.startsWith('/api') && BASE ? url.toString() : `${url.pathname}${url.search}`
}

/**
 * 草稿模式
 *
 * 打开后，所有「小程序内容」的写请求会打到 /api/admin/content/draft/* —— 
 * 只改草稿，客户看不到。点「发布」才整体生效。
 * 这样四个 tab 里十几处调用一行都不用改。
 */
let contentDraftMode = false

export function setContentDraftMode(on: boolean): void {
  contentDraftMode = on
}

export function isContentDraftMode(): boolean {
  return contentDraftMode
}

function ep(path: string): string {
  if (!contentDraftMode) return path
  // 营业与规则 走的是 /api/admin/settings，草稿态要转到 content/draft/settings
  if (path === '/api/admin/settings') return '/api/admin/content/draft/settings'
  if (!path.startsWith('/api/admin/content')) return path
  return path.replace('/api/admin/content', '/api/admin/content/draft')
}

async function request<T>(
  method: string,
  path: string,
  opts: { query?: Query; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = {}
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
  const token = getToken()
  if (opts.auth !== false && token) headers.Authorization = `Bearer ${token}`

  let res: Response
  try {
    res = await fetch(buildUrl(path, opts.query), {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    })
  } catch {
    throw new ApiError(0, '连不上后端：先确认服务器地址、端口和防火墙')
  }

  if (res.status === 401) {
    setToken(null)
    window.dispatchEvent(new Event('fastapp:expired'))
  }

  const text = await res.text()
  // 网关/Caddy 返回 502/504 的 HTML 页面时，JSON.parse 会抛 SyntaxError，
  // 用户只看到"Unexpected token <"——这里兜住，给一句人话。
  let payload: { data?: T; message?: string; code?: string } = {}
  if (text) {
    try {
      payload = JSON.parse(text) as { data?: T; message?: string; code?: string }
    } catch {
      throw new ApiError(
        res.status,
        res.status >= 500 ? '服务器在重启或网关超时，稍等十几秒再试' : `后端返回的不是 JSON（HTTP ${res.status}）`,
        'BAD_RESPONSE',
      )
    }
  }
  if (!res.ok) {
    // 商家后台的接口是分批上的：老部署会遇到 404。直接说清"要更新后端"，
    // 比让人以为是权限或数据问题省一小时。
    const stale =
      res.status === 404 && path.startsWith('/api/admin/')
        ? '（这个接口在当前后端版本里还不存在，把后端重新部署一次就好）'
        : ''
    throw new ApiError(res.status, `${payload.message ?? `请求失败（${res.status}）`}${stale}`, payload.code)
  }
  return (payload.data ?? (payload as unknown)) as T
}

// ---------- H5 预览：一次性预览码 ----------

/**
 * 用后台登录态换一次性预览码（服务端 TTL 5 分钟）。
 *
 * 为什么不在 iframe URL 里直接拼 getToken()：那是 30 天有效的后台 JWT，
 * 会留在浏览器历史、代理日志、Referer 里；一次性的 code 用完即废，
 * 且只能换一张预览页面（服务端 /api/preview/page 消费后作废）。
 */
export async function issuePreviewCode(): Promise<string> {
  const out = await request<{ code?: string; expiresIn?: number }>('POST', '/api/preview/session')
  return String(out?.code ?? '')
}

// ---------- 类型（只列后台用到的字段，其余透传） ----------

export type OrderStatus =
  | 'pending_deposit'
  | 'waiting_shoot'
  | 'copying'
  | 'copied'
  | 'selecting'
  | 'retouch_review'
  | 'pending_balance'
  | 'delivered'
  | 'cancelled'

export interface Order {
  id: string
  orderNo: string
  photographer: 'qinglin' | 'xiaqi'
  status: OrderStatus
  serviceType: 'zhengpian' | 'changzhao'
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
  durationMin?: number
  locationType: string
  locationDetail: string
  contactName: string
  contactPhone: string
  contactWechat?: string
  downloadUrl?: string
  retouchImages?: string[]
  note?: string
  copyFolder?: string
  copiedAt?: string
  deliveredAt?: string
  selecting?: boolean
  revisionCount?: number
  /** 交期承诺：下单时按「套系值 ?? 工作室默认」自动算出的两个日期 */
  selectDeadline?: string | null
  deliverDeadline?: string | null
  /** 商家确认交期的时刻（点「确认交期 / 改期」才会写） */
  promisedAt?: string | null
  /** 客户确认接受的时刻；改期后会被清空，等客户重新确认 */
  acceptedAt?: string | null
  /** 客户申请改期的时刻（派生态，商家改了交期就清空） */
  promiseChangeAt?: string | null
  /** 派生值：none | promised | accepted | overdue | change_requested，不落库 */
  deadlineState?: DeadlineState
  createdAt: string
  updatedAt: string
}

export interface User {
  id: string
  nickname?: string
  phone?: string
  role: 'admin' | 'photographer' | 'customer'
  photographer?: 'qinglin' | 'xiaqi' | null
}

export interface AuthResult {
  token: string
  user: User
}

export interface Photo {
  id: string
  url: string
  title: string
  category: string
  brandId?: string
  featured?: boolean | number
  hero?: boolean | number
  ratio?: number | null
  sort?: number
}

/** 某天某人、按某个套系时长算出来的可约时段（公开接口，不需要登录） */
export interface DaySlot {
  start: string
  end: string
  available: boolean
  reason?: 'booked'
}
export interface DayDetail {
  date: string
  photographer: string
  status: string
  mode: string | null
  /** 日型：正片日 / 场照日 / 未指定（null） */
  kind: 'zhengpian' | 'changzhao' | null
  location?: string
  durationMin: number
  bufferMin: number
  slots: DaySlot[]
  customSlots?: boolean
}

export interface ScheduleDay {
  date: string
  photographer: 'qinglin' | 'xiaqi'
  mode: 'zhengpian' | 'changzhao' | null
  /** 日型：决定这天只能约哪类套系；null = 未指定（两种都能约） */
  kind: 'zhengpian' | 'changzhao' | null
  status: 'open' | 'full' | 'rest'
  location?: string
  capacityMin?: number
  remainMin?: number
}

export interface PhotoPackage {
  id: string
  name: string
  price: number
  durationMin?: number
  bufferMin?: number
  retouchCount?: number
  headcountBand?: 'single' | 'double' | 'group'
  serviceType?: 'zhengpian' | 'changzhao'
  perPerson?: boolean
}

export interface SiteContent {
  studio: { name: string; tagline?: string; phone?: string }
  packages: PhotoPackage[]
  photos: Photo[]
  config: {
    photographers: { value: string; label: string; active?: boolean }[]
    businessHours: { opensAt: string; closesAt: string }
    payment: { depositRate: number; minDepositCents: number; onlineEnabled: boolean }
  }
}

/** 商家动作：与后端 PATCH /api/admin/orders/:id 的 action 一一对应 */
export type AdminAction =
  | 'confirm_offline_payment'
  | 'mark_shot'
  | 'copy_done'
  | 'open_select'
  | 'close_select'
  | 'upload_retouch'
  | 'send_delivery'
  | 'reschedule'
  | 'cancel'

/** 第一批（登录、订单、排期、客片、设置） */
const apiBase = {
  // 登录：先发验证码，再用手机号+验证码换 token（开发环境验证码固定 1234）
  sendCode: (phone: string) =>
    request<{ sent: boolean; devCode?: string }>('POST', '/api/auth/phone-code', { body: { phone }, auth: false }),

  login: (phone: string, code: string) =>
    request<AuthResult>('POST', '/api/auth/phone-login', { body: { phone, code }, auth: false }),

  me: () => request<User>('GET', '/api/auth/me'),

  site: () => request<SiteContent>('GET', '/api/site', { auth: false }),

  adminOrders: (query: { date?: string; status?: string } = {}) =>
    request<Order[]>('GET', '/api/admin/orders', { query }),

  orderAction: (id: string, action: AdminAction, payload: Record<string, unknown> = {}) =>
    request<Order>('PATCH', `/api/admin/orders/${id}`, { body: { action, ...payload } }),

  /** 交期确认 / 改期：写两个 deadline + promised_at；日期变了会清空客户确认（accepted_at） */
  promiseOrder: (id: string, payload: { selectDeadline?: string; deliverDeadline?: string }) =>
    request<Order>('PATCH', `/api/admin/orders/${id}/promise`, { body: payload }),


  /** 这天开了几个位置、哪个满了、具体几点 —— 排期页「当天排期」卡用的就是它 */
  dayDetail: (date: string, photographer: string, packageId?: string) =>
    request<DayDetail>('GET', '/api/schedules/day', {
      query: { date, photographer, ...(packageId ? { packageId } : {}) },
      auth: false,
    }),

  adminSchedules: (month: string, photographer: string) =>
    request<ScheduleDay[]>('GET', '/api/admin/schedules', { query: { month, photographer } }),

  adminPhotos: () => request<Photo[]>('GET', '/api/admin/photos'),

  adminCreatePhoto: (input: { url: string; title?: string; category?: string; brandId?: string }) =>
    request<Photo>('POST', '/api/admin/photos', { body: input }),

  adminDeletePhoto: (id: string) => request<{ ok: boolean }>('DELETE', `/api/admin/photos/${id}`),

  adminSettings: () => request<Settings>('GET', '/api/admin/settings'),

  /** 邮件通知（SMTP）配置：摄影师可读状态（读不到密码），店长可改 */
  mailConfig: () => request<MailConfig>('GET', '/api/admin/mail-config'),

  saveMailConfig: (body: {
    enabled: boolean
    host: string
    port: number
    secure: boolean
    user: string
    /** 空字符串 = 保持原有密码不变 */
    pass: string
    from: string
    fromName: string
  }) => request<MailConfig>('PUT', '/api/admin/mail-config', { body }),

  testMailConfig: (to: string) =>
    request<MailTestResult>('POST', '/api/admin/mail-config/test', { body: { to } }),

  saveSettings: (patch: Partial<Settings>) =>
    pingContent(request<Settings>('PUT', ep('/api/admin/settings'), { body: patch })),

  /**
   * 上传文件 → 返回可直接放进 <img src> 的 URL。
   * 走 multipart，不经过 JSON 信封，所以这里单独实现。
   */
  uploadFile: async (file: File, kind = 'photos'): Promise<string> => {
    const form = new FormData()
    form.append('file', file)
    form.append('kind', kind)
    const token = getToken()
    let res: Response
    try {
      res = await fetch(buildUrl('/api/upload'), {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      })
    } catch {
      throw new ApiError(0, '上传失败：连不上后端')
    }
    const text = await res.text()
    const payload = text ? (JSON.parse(text) as { data?: unknown; message?: string }) : {}
    if (!res.ok) throw new ApiError(res.status, payload.message ?? `上传失败（${res.status}）`)
    // 后端约定：data 就是 URL 字符串
    return typeof payload.data === 'string' ? payload.data : String(payload.data)
  },
}

export interface Settings {
  businessHours: {
    opensAt: string
    closesAt: string
    defaultDurationMin: number
    defaultBufferMin: number
    minSellableMin: number
    closedWeekdays: number[]
  } | null
  payment: { depositRate: number; minDepositCents: number; onlineEnabled: boolean } | null
  policies: Record<string, string> | null
}

/** 工作室发件邮箱（SMTP）配置：后端 settings 里的 mailConfig。pass 永不回传，只看 hasPass。 */
export interface MailConfig {
  enabled: boolean
  host: string
  port: number
  secure: boolean
  user: string
  from: string
  fromName: string
  hasPass: boolean
}

export interface MailTestResult {
  ok: boolean
  message: string
  code?: string
}

// ---------- 优惠券 / 内容 / 统计（第二批接口） ----------

export interface CouponAdmin {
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
  /** true = 券码券，不在客户列表出现，只能靠 code 兑换 */
  codeOnly: boolean
  code: string | null
  codes: { total: number; unused: number }
}

export interface AdminPackage {
  id: string
  name: string
  description: string
  price: number
  price_xiaqi: number | null
  duration: string
  duration_min: number
  buffer_min: number
  retouch_count: number | null
  service_type: 'zhengpian' | 'changzhao'
  per_person: number
  min_guests: number
  active: number
  sort: number
}

export interface AdminComicMedia {
  id: string
  con_id: string
  url: string
  kind: 'poster' | 'banner'
  sort: number
  created_at: string
}

export interface AdminComicCon {
  id: string
  name: string
  cover_url: string
  start_date: string
  end_date: string
  location: string
  description: string | null
  sort: number
  /** 宣传图（外键 ON DELETE CASCADE）。cover_url 是兼容老客户端的封面。 */
  media: AdminComicMedia[]
}

export interface AdminNotice {
  id: string
  title: string
  content: string
  published_at: string
  pinned: number
}

export type EquipmentStatus = 'in_use' | 'repairing' | 'sold'

export interface AdminEquipment {
  id: string
  name: string
  category: 'body' | 'lens' | 'light' | 'gear'
  brand: string
  icon: string | null
  sort: number
  status?: EquipmentStatus
  statusNote?: string | null
  /** 以下五个是"设备价值"用的，可空：没登记就不参与核算 */
  purchasePrice?: number | null
  purchasedAt?: string | null
  expectMonths?: number | null
  maintenanceCost?: number | null
  retiredAt?: string | null
}

/** 设备用量原料：服务端只给数据，收益怎么算由前端决定（三种口径） */
export interface EquipmentUsageRow {
  equipmentId: string
  role: 'primary' | 'extra' | 'backup'
  orderId: string
  date: string
  totalAmount: number
  paidAmount: number
  durationMin: number
}

export interface EquipmentUsagePayload {
  equipment: AdminEquipment[]
  usage: EquipmentUsageRow[]
  demoOrders: number
}

/** 个人偏好：服务端只存 JSON，不认识内容 */
export interface StaffMember {
  id: string
  name: string
  phone: string
  role: 'admin' | 'photographer'
  title: string | null
  photographer: string | null
  permissions: string[]
  disabled: boolean
  /** 收件邮箱：新订单通知发到这里（手机端也可自行绑定） */
  email: string | null
  lastLoginAt: string | null
  createdAt: string
}

export interface ScheduleTemplate {
  id: string
  name: string
  photographer: string | null
  windows: Array<{ start: string; end: string; capacity: number }>
  sort: number
}

export type ParticleMode = 'rainbow' | 'primary' | 'mono'

/** 工作台首页粒子标题的观感设置（0.6.3）：文字 / 配色 / 粒子数量 */
export interface ParticlePrefs {
  text?: string
  colors?: ParticleMode
  count?: number
}

export interface UserPrefs {
  viewMode?: Record<string, string>
  costMethod?: string
  board?: Record<string, unknown>
  particle?: ParticlePrefs
  [key: string]: unknown
}

export interface AdminPartner {
  id: string
  name: string
  category: string
  logo_url: string | null
  icon: string | null
  sort: number
}

export interface AdminPhoto {
  id: string
  url: string
  title: string
  category: string
  brand_id: string | null
  featured: number
  hero: number
  ratio: number | null
  sort: number
}

export interface AdminStudio {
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

export interface DayWindow {
  id: string
  startTime: string
  endTime: string
  capacity: number
}

export interface ContentVersion {
  version: number
  note: string | null
  createdAt: string
}

export interface ContentDraftState {
  draft: unknown | null
  draftUpdatedAt: string | null
  lastVersion: number
}

export interface AdminContent {
  packages: AdminPackage[]
  comicCons: AdminComicCon[]
  notices: AdminNotice[]
  equipment: AdminEquipment[]
  partners: AdminPartner[]
  photos: AdminPhoto[]
  texts: Record<string, string>
  studio: AdminStudio
}

export interface DiagReport {
  now: string
  tables: string[]
  columnCount: number
  columns: Array<{ tbl: string; col: string; typ: string }>
  settingsKeys: string[]
  counts: Array<{ t: string; n: number }>
  missing: { scheduleNote: boolean; orderDuration: boolean; businessHours: boolean }
}

export interface Stats {
  range: { from: string; to: string; days: number }
  totals: {
    orders: number
    validOrders: number
    cancelled: number
    delivered: number
    bookedAmount: number
    paidAmount: number
    depositAmount: number
    avgTicket: number
    collectionRate: number
  }
  byDay: { date: string; orders: number; paid: number }[]
  byPhotographer: { photographer: string; orders: number; paid: number; guests: number }[]
  byPackage: { name: string; orders: number; paid: number }[]
  byStatus: { status: OrderStatus; count: number }[]
}

/** 第二批（优惠券、内容、统计、排期开关） */
const adminBatch = {
  // 优惠券
  adminCoupons: () => request<CouponAdmin[]>('GET', '/api/admin/coupons'),
  createCoupon: (body: {
    name: string
    type: 'amount' | 'percent'
    value: number
    minAmount: number
    validFrom: string
    validTo: string
    targetType: 'zhengpian' | 'changzhao' | 'all'
    stock: number
    codeOnly?: boolean
    code?: string
  }) => request<{ id: string }>('POST', '/api/admin/coupons', { body }),
  deleteCoupon: (id: string) => request<{ ok: boolean }>('DELETE', `/api/admin/coupons/${id}`),
  patchCoupon: (id: string, body: { active?: boolean; stock?: number; validTo?: string; code?: string | null }) =>
    request<{ ok: boolean }>('PATCH', `/api/admin/coupons/${id}`, { body }),
  couponCodes: (id: string) =>
    request<{ code: string; status: string; used_at: string | null }[]>('GET', `/api/admin/coupons/${id}/codes`),
  generateCodes: (id: string, count: number, prefix: string) =>
    request<{ created: number; codes: string[] }>('POST', `/api/admin/coupons/${id}/codes`, {
      body: { count, prefix },
    }),
  grantCoupon: (id: string, phone: string) =>
    request<{ ok: boolean }>('POST', `/api/admin/coupons/${id}/grant`, { body: { phone } }),

  // 内容
  adminContent: () => request<AdminContent>('GET', '/api/admin/content'),
  adminContentDraft: () => request<ContentDraftState>('GET', '/api/admin/content/draft'),
  saveContentDraft: (payload: unknown) =>
    pingContent(request<{ saved: boolean; updatedAt: string }>('PUT', '/api/admin/content/draft', { body: payload })),
  discardContentDraft: () => request<{ cleared: boolean }>('DELETE', '/api/admin/content/draft'),
  publishContent: (note?: string) =>
    pingContent(request<{ version: number }>('POST', '/api/admin/content/publish', { body: { note } })),
  adminContentVersions: () => request<ContentVersion[]>('GET', '/api/admin/content/versions'),
  snapshotContent: (note?: string) =>
    request<{ version: number }>('POST', '/api/admin/content/versions', { body: { note } }),
  restoreContentVersion: (version: number) =>
    pingContent(request<{ restored: number }>('POST', `/api/admin/content/versions/${version}/restore`)),
  saveStudio: (body: Record<string, unknown>) =>
    pingContent(request<{ ok: boolean }>('PUT', ep('/api/admin/content/studio'), { body })),
  saveText: (key: string, value: string) =>
    pingContent(
      request<{ ok: boolean }>('PUT', ep('/api/admin/content/texts?key=' + encodeURIComponent(key)), { body: { value } }),
    ),
  patchPhoto: (id: string, body: Record<string, unknown>) =>
    request<{ ok: boolean }>('PATCH', '/api/admin/content/photos/' + id, { body }),
  diag: () => request<DiagReport>('GET', '/api/admin/diag'),
  patchPackage: (id: string, body: Record<string, unknown>) =>
    pingContent(request<{ ok: boolean }>('PATCH', ep(`/api/admin/content/packages/${id}`), { body })),
  createComicCon: (body: Record<string, unknown>) =>
    request<{ id: string }>('POST', ep('/api/admin/content/comic-cons'), { body }),
  patchComicCon: (id: string, body: Record<string, unknown>) =>
    request<{ ok: boolean }>('PATCH', ep(`/api/admin/content/comic-cons/${id}`), { body }),
  deleteComicCon: (id: string) => request<{ ok: boolean }>('DELETE', ep(`/api/admin/content/comic-cons/${id}`)),
  /** 宣传图直写线上表（不走草稿、不被 ep() 改写成 draft 路径） */
  addComicMedia: (conId: string, body: { url: string; kind?: 'poster' | 'banner' }) =>
    pingContent(
      request<{ id: string; media: AdminComicMedia[] }>('POST', `/api/admin/comic-cons/${conId}/media`, { body }),
    ),
  deleteComicMedia: (conId: string, mediaId: string) =>
    pingContent(
      request<{ ok: boolean; media: AdminComicMedia[] }>('DELETE', `/api/admin/comic-cons/${conId}/media/${mediaId}`),
    ),
  createNotice: (body: Record<string, unknown>) => request<{ id: string }>('POST', ep('/api/admin/content/notices'), { body }),
  patchNotice: (id: string, body: Record<string, unknown>) =>
    request<{ ok: boolean }>('PATCH', ep(`/api/admin/content/notices/${id}`), { body }),
  deleteNotice: (id: string) => request<{ ok: boolean }>('DELETE', ep(`/api/admin/content/notices/${id}`)),
  createEquipment: (body: Record<string, unknown>) =>
    request<{ id: string }>('POST', '/api/admin/content/equipment', { body }),
  patchEquipment: (id: string, body: Record<string, unknown>) =>
    request<{ ok: boolean }>('PATCH', `/api/admin/content/equipment/${id}`, { body }),
  deleteEquipment: (id: string) => request<{ ok: boolean }>('DELETE', `/api/admin/content/equipment/${id}`),
  deletePartner: (id: string) => request<{ ok: boolean }>('DELETE', ep(`/api/admin/content/partners/${id}`)),
  createPartner: (body: { name: string; category?: string; icon?: string | null; logoUrl?: string | null; sort?: number }) =>
    request<{ id: string }>('POST', ep('/api/admin/content/partners'), { body }),
  patchPartner: (id: string, body: { name?: string; category?: string; icon?: string | null; logoUrl?: string | null; sort?: number }) =>
    request<AdminPartner>('PATCH', ep(`/api/admin/content/partners/${id}`), { body }),

  // 统计
  adminStats: (from?: string, to?: string) => request<Stats>('GET', '/api/admin/stats', { query: { from, to } }),

  // 排期开关（请假 / 不可约）
  setScheduleDay: (body: {
    date: string
    photographer: 'qinglin' | 'xiaqi'
    status: 'open' | 'rest'
    note?: string
    force?: boolean
  }) => request<{ ok: boolean }>('PUT', '/api/admin/schedule-day', { body }),

  /** 切换某天的日型（正片日 / 场照日 / 未指定），传 null = 未指定 */
  setDayKind: (date: string, photographer: 'qinglin' | 'xiaqi', kind: 'zhengpian' | 'changzhao' | null) =>
    request<{ ok: boolean; date: string; photographer: string; kind: 'zhengpian' | 'changzhao' | null }>(
      'PATCH',
      `/api/admin/schedule-days/${date}`,
      { body: { photographer, kind } },
    ),

  /** 某天某摄影师手排的可约时段 */
  adminWindows: (date: string, photographer: string) =>
    request<{ date: string; photographer: string; windows: DayWindow[] }>('GET', '/api/admin/windows', {
      query: { date, photographer },
    }),

  /** 整组替换某天的时段（传空数组 = 回到"营业时间 + 套系时长"自动切分） */
  saveWindows: (body: { date: string; photographer: 'qinglin' | 'xiaqi'; windows: Array<{ start: string; end: string; capacity?: number }> }) =>
    request<{ date: string; photographer: string; windows: DayWindow[] }>('PUT', '/api/admin/windows', { body }),

  /** 手工建单（电话单 / 到店单），字段与客户自助下单一致 */
  createManualOrder: (body: {
    photographer: 'qinglin' | 'xiaqi'
    date: string
    slotStart: string
    packageId?: string
    serviceType?: 'zhengpian' | 'changzhao'
    guestCount?: number
    contactName?: string
    contactPhone?: string
    locationType?: 'outdoor' | 'comic_con'
    locationDetail?: string
    note?: string
    /** 补录：挂到已有账号；不给就按手机号找，找不到建占位账号 */
    userId?: string
    status?:
      | 'pending_deposit'
      | 'waiting_shoot'
      | 'copying'
      | 'copied'
      | 'selecting'
      | 'retouch_review'
      | 'pending_balance'
      | 'delivered'
    /** 补录：已经收到的钱（分） */
    paidAmount?: number
  }) => request<Order>('POST', '/api/admin/orders', { body }),

  /** 订单详情：原图 / 交付 / 沟通过程 / 计划 / 日志 一次拿全 */
  orderFull: (id: string) => request<OrderFull>('GET', `/api/admin/orders/${id}/full`),

  /** 登记一个已上传的文件到订单（原图/试修/终稿/方案） */
  addOrderFile: (id: string, body: { kind: 'raw' | 'retouch' | 'final' | 'preview' | 'plan' | 'other'; name: string; url: string; size?: number; note?: string }) =>
    request<{ id: string }>('POST', `/api/admin/orders/${id}/files`, { body }),

  removeOrderFile: (id: string, fileId: string) =>
    request<{ ok: boolean }>('DELETE', `/api/admin/orders/${id}/files/${fileId}`),

  /** 沟通过程：一张单一串记录，按阶段分条 */
  addOrderMessage: (id: string, body: { stage: OrderStage; sender?: 'customer' | 'studio'; body: string }) =>
    request<{ id: string }>('POST', `/api/admin/orders/${id}/messages`, { body }),

  /**
   * 完单：必须显式选交付方式（二选一，服务端校验）。
   *  - `{ finalFileIds }`：用已上传的终稿做取件包（单个直接用文件地址，多个服务端打 zip）
   *  - `{ downloadUrl }`：商家自己的外部网盘链接
   * 不传/两个都传会被后端 400（NO_DELIVERY_TARGET / AMBIGUOUS_DELIVERY_TARGET）。
   */
  finalizeOrder: (id: string, body: { downloadUrl?: string; finalFileIds?: string[] }) =>
    request<Order>('POST', `/api/admin/orders/${id}/finalize`, { body }),

  /** 导出打包（zip）—— 带 token 取回 blob，由页面触发下载 */
  exportOrder: async (id: string): Promise<Blob> => {
    const r = await fetch(buildUrl(`/api/admin/orders/${id}/export`), {
      headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
    })
    if (!r.ok) throw new ApiError(r.status, `导出失败（${r.status}）`)
    return r.blob()
  },

  /** 计划：客户需求(client_brief) / 拍摄计划(studio_plan) */
  savePlan: (id: string, body: { kind?: 'client_brief' | 'studio_plan'; note?: string; pdfUrl?: string; status?: 'draft' | 'sent' | 'approved' | 'rejected' }) =>
    request<{ id: string }>('PUT', `/api/admin/orders/${id}/plan`, { body }),

  /**
   * 计划里的设备（当天要带什么）。与手机端「编辑清单」同一份数据：
   * `PUT /api/admin/orders/:id/plan/equipment`，body 只有 `{ items }`，
   * 后端自己找/建 studio_plan（不再要求客户端传 planId）。
   * 台账设备 id 是 `eq-1` 这种短 id，落库只认 26 字符 id，所以短 id 走 customLabel。
   */
  setPlanEquipment: (
    id: string,
    items: Array<{
      equipmentId?: string
      customLabel?: string
      role?: 'must' | 'optional' | 'spare'
      /** 携带件数 1–99；不传默认 1 */
      qty?: number
    }>,
  ) => request<{ count: number }>('PUT', `/api/admin/orders/${id}/plan/equipment`, { body: { items } }),

  /** 订单补录：按手机号 / 账号 / 昵称找人 */
  backfillSearch: (q: string) =>
    request<BackfillUser[]>('GET', '/api/admin/backfill/search', { query: { q } }),

  /** 订单补录：还没绑定的占位账号 */
  backfillPlaceholders: () => request<BackfillPlaceholder[]>('GET', '/api/admin/backfill/placeholders'),

  /** 把占位账号的订单并到真实账号 */
  backfillMerge: (fromId: string, toUserId: string) =>
    request<{ moved: number }>('POST', '/api/admin/backfill/merge', { body: { fromId, toUserId } }),

  /** 改签（换日期/时段）—— 走订单动作，会释放旧时段再占新时段 */
  rescheduleOrder: (id: string, body: { date: string; slotStart: string; slotEnd: string; note?: string }) =>
    request<Order>('PATCH', `/api/admin/orders/${id}`, { body: { action: 'reschedule', ...body } }),

  /** 个人偏好（视图模式 / 核算口径 / 布局） */
  staff: () =>
    request<{
      staff: StaffMember[]
      permissions: Array<{ value: string; label: string }>
      defaults: Record<string, string[]>
      photographers: Array<{ value: string; name: string }>
    }>('GET', '/api/admin/staff'),

  createStaff: (body: { name: string; phone: string; role: 'admin' | 'photographer'; title?: string; photographer?: string | null; permissions?: string[] }) =>
    request<StaffMember>('POST', '/api/admin/staff', { body }),

  deleteStaff: (id: string) => request<{ ok: boolean }>('DELETE', `/api/admin/staff/${id}`),

  updateStaff: (id: string, body: { name?: string; title?: string | null; role?: 'admin' | 'photographer'; photographer?: string | null; permissions?: string[]; disabled?: boolean }) =>
    request<StaffMember>('PATCH', `/api/admin/staff/${id}`, { body }),

  /** 店长给某个账号设置收件邮箱（空字符串 = 清空） */
  setStaffEmail: (id: string, email: string) =>
    request<StaffMember>('POST', `/api/admin/staff/${id}/email`, { body: { email } }),

  /** 本人绑定/修改自己的收件邮箱（手机端「我的收件邮箱」也走这个） */
  updateMyEmail: (email: string) => request<{ email: string | null }>('PUT', '/api/me/email', { body: { email } }),

  scheduleTemplates: () => request<ScheduleTemplate[]>('GET', '/api/admin/schedule-templates'),

  createScheduleTemplate: (body: { name: string; photographer?: string | null; windows: Array<{ start: string; end: string; capacity: number }> }) =>
    request<ScheduleTemplate>('POST', '/api/admin/schedule-templates', { body }),

  deleteScheduleTemplate: (id: string) =>
    request<{ ok: boolean }>('DELETE', `/api/admin/schedule-templates/${id}`),

  backupImport: (payload: unknown) => request<{ counts: Record<string, number> }>('POST', '/api/admin/backup/import', { body: payload }),

  prefs: () => request<{ payload: UserPrefs }>('GET', '/api/admin/prefs'),
  savePrefs: (payload: UserPrefs) => request<{ ok: boolean }>('PUT', '/api/admin/prefs', { body: { payload } }),

  /** 设备用量原始数据（本地算收益用） */
  equipmentUsage: (from?: string, to?: string) =>
    request<EquipmentUsagePayload>('GET', '/api/admin/content/equipment/usage', {
      query: { from, to },
    }),
}

/**
 * 页面只认这一个 `api`，两批方法合并在一起。
 * 用 Object.assign 而不是把 200 行全塞进一个字面量，是为了让"第一批/第二批"边界显式可见。
 */
export type OrderStage = 'brief' | 'prepare' | 'shoot' | 'retouch' | 'deliver' | 'after'

export interface OrderFile {
  id: string
  order_id: string
  kind: 'raw' | 'retouch' | 'final' | 'preview' | 'plan' | 'other'
  name: string
  url: string
  size: number
  note: string | null
  created_at: string
}

export interface OrderMessage {
  id: string
  stage: OrderStage
  sender: 'customer' | 'studio'
  body: string
  created_at: string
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

export interface PlanEquipment {
  id: string
  plan_id: string
  equipment_id: string | null
  custom_label: string | null
  role: 'must' | 'optional' | 'spare'
  /** 携带件数（同一型号可能带多件） */
  qty: number
  check_state: 'none' | 'packed' | 'on_site' | 'missing'
  check_note: string | null
  checked_at: string | null
  name: string
  category: string | null
  brand: string | null
}

export interface OrderLog {
  id: string
  action: string
  actor_id: string | null
  payload: unknown
  created_at: string
}

/** 客户在小程序里的选图结果：只有文件名与是否选中，图仍在摄影本地 */
/**
 * 内容类改动成功后广播一次「内容变了」。
 *
 * 为什么不在页面里各自 refresh：文案、套餐、漫展、公告是四个不同的编辑器
 * （其中「门店与文案」还是独立页面 embedded 进来的），各自加一遍监听会漏。
 * 统一在 api 层发一次，Content 页那一个监听器就够了。
 */
export const CONTENT_CHANGED = 'qtna:content-changed'

function pingContent<T>(p: Promise<T>): Promise<T> {
  p.then(
    () => window.dispatchEvent(new Event(CONTENT_CHANGED)),
    () => undefined,
  )
  return p
}

export interface OrderSelection {
  id: string
  file_name: string
  picked: number
  created_at: string
}

export interface OrderFull {
  order: Order
  customer: { nickname: string; phone: string | null }
  files: OrderFile[]
  messages: OrderMessage[]
  plans: OrderPlan[]
  equipment: PlanEquipment[]
  selections: OrderSelection[]
  logs: OrderLog[]
}

export interface BackfillUser {
  id: string
  nickname: string
  phone: string | null
  username: string | null
  placeholder: boolean
  orderCount: number
  paidSum: number
}

export interface BackfillPlaceholder {
  id: string
  nickname: string
  phone: string | null
  note: string | null
  createdAt: string
  orderCount: number
  totalSum: number
}

export const api = Object.assign(apiBase, adminBatch)
