import type { OrderStatus } from '@/lib/order-status'

export type Photographer = 'qinglin' | 'xiaqi'
export type ServiceType = 'zhengpian' | 'changzhao'
export type LocationType = 'outdoor' | 'studio' | 'comic'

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
  weekday: number
  status: 'open' | 'rest' | 'full'
  slots: Slot[]
  comicConId?: string
  location?: string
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

export interface OrderFull {
  order: Order
  customer: { nickname: string; phone: string | null }
  files: Array<{ id: string; kind: string; name: string; url: string; size: number; created_at: string }>
  messages: Array<{ id: string; stage: string; sender: 'customer' | 'studio'; body: string; created_at: string }>
  plans: OrderPlan[]
  equipment: PlanEquipment[]
  logs: Array<{ id: string; action: string; created_at: string }>
}
