/**
 * 领域类型 —— 前后端共享的契约（未来抽到 packages/contracts）
 *
 * 约定：
 * 1. 金额一律用「分」的整数（cents），不再用元的小数。展示时经 formatMoney 转换。
 * 2. 日期一律用 'YYYY-MM-DD' 字符串，时间用 'HH:mm'，避免时区与 Date 序列化问题。
 * 3. 命名用 camelCase，后端（MySQL 下划线）在 API 层做一次映射，前端永远只见 camelCase。
 */

/** 摄影师：业务上固定两位 */
export type Photographer = 'qinglin' | 'xiaqi'

/** 订单八态（2026-12-02 按交付流程重排：待修图拆成待拷贝/拷贝完成，中间插入客户选图） */
export type OrderStatus =
  | 'pending_deposit' // 未付定金
  | 'waiting_shoot' // 已付定金待拍摄
  | 'copying' // 拍完，照片还在卡里
  | 'copied' // 已拷贝到电脑，可开始修
  | 'selecting' // 客户选图（带水印、禁止保存）
  | 'retouch_review' // 试修收图
  | 'pending_balance' // 待付尾款
  | 'delivered' // 已交付
  | 'cancelled' // 已取消（主流程之外的状态，不计入六态进度条）

/** 接单类型：正片 / 场照 */
export type ServiceType = 'zhengpian' | 'changzhao'

/** 拍摄地点类型：外拍 / 漫展现场 */
export type LocationType = 'outdoor' | 'comic_con'

export type UserRole = 'admin' | 'photographer' | 'customer'

export interface User {
  id: string
  nickname: string
  avatarUrl?: string
  role: UserRole
  /** 当 role=photographer 时有值 */
  photographer?: Photographer
  phone?: string
  /** 游客账号：可以下单，但换设备即丢失 */
  isGuest?: boolean
}

export interface Studio {
  name: string
  enName: string
  tagline: string
  intro: string
  mode: string
  phone: string
  wechat: string
  email?: string
  foundedYear: number
  /** 已服务家庭数（首页数字展示） */
  families?: number
  /** 好评率（0-100） */
  rating?: number
}

export interface PhotoPackage {
  id: string
  name: string
  description: string
  /** 单价（分）。团片时为每人单价 */
  price: number
  /** 两位摄影师不同价时的覆盖值（分） */
  priceByPhotographer?: Partial<Record<Photographer, number>>
  duration: string
  /** 拍摄时长（分钟）：排期按时长推导时段，不再用固定两小时槽 */
  durationMin?: number
  /** 拍完后的缓冲（分钟），交通/换场/喘息 */
  bufferMin?: number
  /** 交付精修张数；空表示由租户按经验定 */
  retouchCount?: number
  /** 人数档：单人 / 双人 / 团片（团片按人计） */
  headcountBand?: 'single' | 'double' | 'group'
  /** 谁来选片：工作室 / 客户 */
  selector?: 'workshop' | 'customer'
  tags: string[]
  serviceType: ServiceType
  perPerson?: boolean
  minGuests?: number
}

export interface Photo {
  id: string
  url: string
  title: string
  /** 分类（摄影师/题材），保留给旧数据 */
  category: string
  /** 所属品牌 = site.partners 的 id，客片页按品牌筛选 */
  brandId?: string
  featured?: boolean
  hero?: boolean
  /** 宽高比 = width / height，用于瀑布流占位 */
  ratio?: number
}

/** 漫展宣传图（后台「上传宣传图」入库，后端 comic_media 表） */
export interface ComicMedia {
  id: string
  url: string
  kind: 'poster' | 'banner'
  sort: number
}

export interface ComicCon {
  id: string
  name: string
  /** 兼容字段：老数据只有这一张封面；新上传的第一张宣传图会自动回填到这里 */
  coverUrl: string
  startDate: string
  endDate: string
  location: string
  description?: string
  /** 宣传图列表（横滑展示）；老接口/旧缓存可能没有，读的时候要兜底成 [] */
  media?: ComicMedia[]
}

export type ComicConStatus = 'upcoming' | 'ongoing' | 'ended'

export interface Equipment {
  id: string
  name: string
  category: 'body' | 'lens' | 'light' | 'gear'
  brand: string
  icon?: string
}

export interface Partner {
  id: string
  name: string
  category: string
  logoUrl?: string
  icon?: string
}

export type DayStatus = 'open' | 'full' | 'rest'

export interface ScheduleSlot {
  id: string
  start: string
  end: string
  /** 可接单数量 */
  capacity: number
  /** 已占用数量 */
  booked: number
}

export interface ScheduleDay {
  date: string
  photographer: Photographer
  /** 当日接单类型；null 表示未设置 */
  mode: ServiceType | null
  /**
   * 日型：正片日只能约正片类套系，场照日只能约场照类；
   * null / undefined = 未指定（两种都能约，保持旧行为）
   */
  kind?: ServiceType | null
  status: DayStatus
  /** 场照模式下的地点 */
  location?: string
  /** 当日可售总时长（分钟），由营业时间窗口算出 */
  capacityMin?: number
  /** 剩余可售时长（分钟）= capacityMin - Σ(拍摄 + 缓冲) */
  remainMin?: number
  slots: ScheduleSlot[]
}

/** 按拍摄时长推导出来的时段（不再用固定的两小时槽） */
export interface SlotOption {
  /** HH:mm */
  start: string
  /** HH:mm */
  end: string
  available: boolean
  reason?: 'booked'
}

/** `GET /api/schedules/day` 的返回：某天某摄影师的可用时段 */
export interface DayDetail {
  date: string
  photographer: Photographer
  status: DayStatus
  mode: ServiceType | null
  /** 日型：正片日 / 场照日 / 未指定（null） */
  kind?: ServiceType | null
  location?: string
  /** 该套系的拍摄时长（分钟） */
  durationMin: number
  /** 拍完后的缓冲（分钟） */
  bufferMin: number
  slots: SlotOption[]
}

export type CouponType = 'amount' | 'percent'

export interface Coupon {
  id: string
  name: string
  type: CouponType
  /** amount: 立减金额（分）；percent: 折扣百分比，如 88 表示 88% */
  value: number
  /** 门槛金额（分），0 表示无门槛 */
  minAmount: number
  validFrom: string
  validTo: string
  targetType: ServiceType | 'all'
  claimed?: boolean
  used?: boolean
}

export interface CouponCode {
  code: string
  couponId: string
  status: 'unused' | 'used'
  usedAt?: string
}

export type DeadlineState = 'none' | 'promised' | 'accepted' | 'overdue' | 'change_requested'

/**
 * 订单留言 —— 客户与工作室的沟通。
 * 客户视角只会有 sender/body/createdAt 三个字段（后端按此裁剪，见 orderMessages.ts）。
 */
export interface OrderMessage {
  sender: 'customer' | 'studio'
  body: string
  createdAt: string
}

/**
 * 订单文件（后端 `order_files`）。
 * 业务口径：原图不上云，只有待选（preview）/ 试修（retouch/final）/ 计划图（plan）会出现在这里。
 */
export interface OrderFile {
  id: string
  kind: 'preview' | 'retouch' | 'final' | 'plan' | 'raw' | 'other' | string
  /** 展示名（上传时的原始文件名） */
  name: string
  /**
   * 与 LrC 本地文件比对用的文件名（后端取 fs_name，老数据回退 url basename）。
   * 选图提交时传给后端的就是它 —— 摄影师电脑里按这个文件名找图。
   */
  fileName: string
  url: string
  size?: number
  note?: string
  createdAt?: string
}

/** 客户选图结果（后端 `order_selections`）：file_name 与 OrderFile.fileName 对应 */
export interface OrderSelection {
  fileName: string
  picked: boolean
  createdAt?: string
}

/**
 * 拍摄参考 —— 客户上传的参考图 + 一句想法，工作室也会回图。
 * 后端接口在并行开发中，小程序按 `{ references: [...] }` 读取，404 时降级成"后端待更新"。
 */
export interface OrderReference {
  id: string
  url: string
  note?: string
  /** customer = 客户传的（自己这侧有底色）；studio = 工作室传的 */
  sender: 'customer' | 'studio'
  createdAt: string
}

export interface Order {
  id: string
  orderNo: string
  userId: string
  photographer: Photographer
  status: OrderStatus
  serviceType: ServiceType
  packageId: string
  packageName: string
  /** 套餐单价（分） */
  packagePrice: number
  guestCount: number
  /** 应收合计（分，已扣优惠） */
  totalAmount: number
  /** 定金（分） */
  depositAmount: number
  /** 尾款（分） */
  balanceAmount: number
  /** 优惠金额（分） */
  discountAmount: number
  /** 实付累计（分） */
  paidAmount: number
  scheduledDate: string
  slotStart: string
  slotEnd: string
  locationType: LocationType
  locationDetail: string
  contactName: string
  contactPhone: string
  contactWechat?: string
  couponId?: string
  /** 成片网盘链接（已交付后才有） */
  downloadUrl?: string
  note?: string
  /** 漫展现场位置图（摄影师上传） */
  siteMapUrl?: string
  /** 试修图（客户确认前） */
  retouchImages?: string[]
  createdAt: string
  updatedAt: string
  // ---- 交期承诺（2026-12 新增）----
  /** 选图截止日（下单时按「套餐值 ?? 工作室默认」自动算） */
  selectDeadline?: string | null
  /** 交付截止日（也就是承诺的「几号前交图」） */
  deliverDeadline?: string | null
  /** 工作室确认交期的时刻；空 = 还没承诺 */
  promisedAt?: string | null
  /** 客户确认接受的时刻；改期后会被后端清空，需要重新确认 */
  acceptedAt?: string | null
  /** 客户申请改期的时刻 */
  promiseChangeAt?: string | null
  /** 后端算好的派生状态，前端只展示 */
  deadlineState?: DeadlineState
  /**
   * 订单留言（客户视角）。列表与详情接口都会带上：
   * 列表用来算"有 N 条新回复"红点，详情页用来渲染聊天记录。
   */
  messages?: OrderMessage[]
  /** 待选图（kind=preview）—— 目前由 `GET /api/orders/:id/selections` 单独返回，详情接口不带 */
  files?: OrderFile[]
  /** 已提交的选图结果 —— 同上，单独接口返回 */
  selections?: OrderSelection[]
  /** 拍摄参考（客户/工作室各侧的参考图 + 想法）—— 单独接口返回，后端未上线时为空 */
  references?: OrderReference[]
}

export interface OrderDelivery {
  orderId: string
  url: string
  password?: string
  images: string[]
  note?: string
  createdAt: string
}

/**
 * 摄影师档案 —— 后端 `photographers` 表。
 * 旧系统把它写成 TS 的枚举 `'qinglin' | 'xiaqi'`，加第三位摄影师要发版；
 * 现在名单、昵称、头像、是否接单全部由后端下发。
 */
export interface PhotographerInfo {
  value: Photographer
  label: string
  avatarUrl?: string
  /** 一句话介绍，预约页展示 */
  intro?: string
  /** false = 暂停接单，前端不展示 */
  active?: boolean
}

/** 定金规则 —— 后端 `payment_config`，改比例不需要发版（这是收钱链路，不能写死） */
export interface PaymentConfig {
  /** 定金比例，0.3 = 30% */
  depositRate: number
  /** 定金下限（分） */
  minDepositCents: number
  /** 是否开放线上支付；false 时只能线下收款 */
  onlineEnabled: boolean
}

/** 报价入参：只传用户的选择，金额（尤其定金）由服务端算 */
export interface QuoteInput {
  packageId: string
  photographer: Photographer
  /** 团片人数；非团片传 1 */
  guestCount?: number
  /** 用券时传，服务端会重新校验券是否可用 */
  couponId?: string
}

/** 报价结果：与后端 lib/money.ts、前端 shared/pricing.ts 共用同一套公式 */
export interface QuoteResult {
  subtotal: number
  discount: number
  total: number
  deposit: number
  balance: number
  /** 当前生效的定金比例（来自 settings.payment） */
  depositRate: number
  /** 当前生效的定金下限（分） */
  minDepositCents: number
}

/** 营业时间与默认时长 —— 运营在开通向导里改，改完不用发版 */
export interface BusinessHours {
  /** HH:mm */
  opensAt: string
  /** HH:mm */
  closesAt: string
  /** 商品没写时长时的兜底（分钟） */
  defaultDurationMin: number
  /** 商品没写缓冲时的兜底（分钟） */
  defaultBufferMin: number
  /** 剩余时长小于这个值就不再接受预约（分钟） */
  minSellableMin: number
  /** 固定休息日，0=周日 … 6=周六 */
  closedWeekdays: number[]
}

/** 所有"运营会改、且改完不该发版"的配置，统一随 /api/site 下发 */
export interface SiteConfig {
  photographers: PhotographerInfo[]
  payment: PaymentConfig
  businessHours: BusinessHours
  /** 客片分类（含 all） */
  categories: { value: string; label: string }[]
  /** 退款/改签说明等长文案，key 自定义 */
  policies?: Record<string, string>
}

/** 站点内容聚合：一次请求拿齐首页所需，避免小程序端并发过多 */
export interface SiteContent {
  studio: Studio
  packages: PhotoPackage[]
  photos: Photo[]
  comicCons: ComicCon[]
  equipment: Equipment[]
  partners: Partner[]
  notices: Notice[]
  /** 可后台改写的文案，key 形如 home.section_featured */
  texts: Record<string, string>
  /** 运营配置（摄影师名单、定金比例、时段模板、分类） */
  config: SiteConfig
}

/** 公告：档期变动、节假日安排、活动信息 */
export interface Notice {
  id: string
  title: string
  content: string
  publishedAt: string
  pinned?: boolean
}

export interface AuthResult {
  token: string
  user: User
}

/** 创建订单的入参 */
export interface CreateOrderInput {
  photographer: Photographer
  serviceType: ServiceType
  packageId: string
  guestCount: number
  scheduledDate: string
  slotStart: string
  slotEnd: string
  locationType: LocationType
  locationDetail: string
  contactName: string
  contactPhone: string
  contactWechat?: string
  couponId?: string
  note?: string
}

/** 支付参数（微信 wx.requestPayment 所需） */
export interface PayParams {
  timeStamp: string
  nonceStr: string
  package: string
  signType: 'RSA' | 'MD5'
  paySign: string
}
