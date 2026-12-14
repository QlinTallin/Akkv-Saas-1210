import type { HttpMethod, QueryValue } from '../http'
import { ApiError } from '../errors'
import { calcAmounts, couponDiscount, subtotalOf } from '@/shared/pricing'
import { addDays, todayStr } from '@/shared/format'
import type {
  AuthResult,
  Coupon,
  CreateOrderInput,
  Order,
  OrderStatus,
  PayParams,
  ScheduleDay,
  User,
} from '@/shared/types'
import * as db from './data'

/**
 * mock 路由 —— 与真实后端保持完全相同的 URL 与返回结构。
 * 后端同学直接照 src/api/endpoints.ts + 这里的 if 分支实现即可。
 */

const delay = (ms = 220) => new Promise<void>(resolve => setTimeout(resolve, ms))

const MOCK_USER: User = {
  id: 'u-demo',
  nickname: '林同学',
  role: 'customer',
  phone: '17333537970',
}

let orders: Order[] = [...db.DEMO_ORDERS]
let claimedCouponIds: string[] = []
let seq = 1002

function nextOrderNo(): string {
  seq += 1
  const stamp = todayStr().replace(/-/g, '')
  return `ORD${stamp}${String(seq).padStart(4, '0')}`
}

function findOrder(id: string): Order {
  const found = orders.find(o => o.id === id)
  if (!found) throw new ApiError('订单不存在', 404, 'ORDER_NOT_FOUND')
  return found
}

function updateStatus(order: Order, status: OrderStatus, patch: Partial<Order> = {}): Order {
  const next: Order = { ...order, ...patch, status, updatedAt: todayStr() }
  orders = orders.map(o => (o.id === order.id ? next : o))
  return next
}

function couponList(): { available: Coupon[]; mine: Coupon[] } {
  const all = db.COUPONS.map(c => ({ ...c, claimed: claimedCouponIds.includes(c.id) }))
  return {
    available: all.filter(c => !c.claimed),
    mine: all.filter(c => c.claimed),
  }
}

export interface MockOptions {
  query?: Record<string, QueryValue>
  data?: unknown
  auth?: boolean
}

export async function mockRequest<T>(
  method: HttpMethod,
  path: string,
  opts: MockOptions = {},
): Promise<T> {
  await delay()
  const q = opts.query ?? {}
  const body = (opts.data ?? {}) as Record<string, unknown>
  const str = (k: string) => String(body[k] ?? '')
  const num = (k: string) => Number(body[k] ?? 0)

  // ---------- 认证 ----------
  if (method === 'POST' && path === '/api/auth/wechat-login') {
    return { token: 'mock-token', user: MOCK_USER } as AuthResult as T
  }
  if (method === 'POST' && path === '/api/auth/phone-code') {
    return { sent: true, devCode: '1234' } as unknown as T
  }
  if (method === 'POST' && path === '/api/auth/phone-login') {
    if (str('code') !== '1234') throw new ApiError('验证码不正确', 400, 'BAD_CODE')
    return { token: 'mock-token', user: { ...MOCK_USER, phone: str('phone') } } as AuthResult as T
  }
  if (method === 'POST' && path === '/api/auth/guest') {
    return { token: 'mock-token', user: { ...MOCK_USER, isGuest: true } } as AuthResult as T
  }
  if (method === 'GET' && path === '/api/auth/me') {
    return MOCK_USER as unknown as T
  }

  // ---------- 站点内容 ----------
  if (method === 'GET' && path === '/api/site') {
    return db.siteContent() as unknown as T
  }

  // ---------- 报价（金额以服务端为准；mock 用同一套 pricing 公式复算） ----------
  if (method === 'POST' && path === '/api/site/quote') {
    const packageId = str('packageId')
    const pkg = db.PACKAGES.find(p => p.id === packageId)
    if (!pkg) throw new ApiError('套餐不存在', 404, 'PACKAGE_NOT_FOUND')
    const photographer = (str('photographer') === 'xiaqi' ? 'xiaqi' : 'qinglin') as 'qinglin' | 'xiaqi'
    const guestCount = Math.max(1, num('guestCount') || 1)
    const subtotal = subtotalOf(pkg, photographer, guestCount)
    const coupon = str('couponId') ? db.COUPONS.find(c => c.id === str('couponId')) : undefined
    const discount = couponDiscount(coupon, subtotal)
    const payment = db.siteContent().config.payment
    const amounts = calcAmounts(subtotal, discount, {
      rate: payment.depositRate,
      minDepositCents: payment.minDepositCents,
    })
    return {
      subtotal,
      discount: amounts.discount,
      total: amounts.total,
      deposit: amounts.deposit,
      balance: amounts.balance,
      depositRate: payment.depositRate,
      minDepositCents: payment.minDepositCents,
    } as unknown as T
  }

  // ---------- 排期 ----------
  if (method === 'GET' && path === '/api/schedules/day') {
    const date = String(q.date ?? todayStr())
    const photographer = (q.photographer === 'xiaqi' ? 'xiaqi' : 'qinglin') as 'qinglin' | 'xiaqi'
    const packageId = String(q.packageId ?? '')
    return db.buildDayDetail(date, photographer, packageId) as unknown as T
  }

  if (method === 'GET' && path === '/api/schedules') {
    const month = String(q.month ?? todayStr().slice(0, 7))
    const photographer = (q.photographer === 'xiaqi' ? 'xiaqi' : 'qinglin') as 'qinglin' | 'xiaqi'
    return db.buildSchedule(month, photographer) as ScheduleDay[] as unknown as T
  }

  // ---------- 优惠券 ----------
  if (method === 'GET' && path === '/api/coupons') {
    return couponList() as unknown as T
  }
  if (method === 'POST' && path.startsWith('/api/coupons/') && path.endsWith('/claim')) {
    const id = path.replace('/api/coupons/', '').replace('/claim', '')
    if (!claimedCouponIds.includes(id)) claimedCouponIds = [...claimedCouponIds, id]
    return couponList() as unknown as T
  }
  if (method === 'POST' && path === '/api/coupons/redeem') {
    const code = str('code').toUpperCase()
    if (code.length < 6) throw new ApiError('请输入正确的券码', 400, 'BAD_CODE')
    return { code, couponId: db.COUPONS[0].id, status: 'unused' } as unknown as T
  }

  // ---------- 订单 ----------
  if (method === 'GET' && path === '/api/orders') {
    const status = q.status as OrderStatus | undefined
    const list = status ? orders.filter(o => o.status === status) : orders
    return list as unknown as T
  }
  if (method === 'GET' && path.startsWith('/api/orders/')) {
    return findOrder(path.replace('/api/orders/', '')) as unknown as T
  }
  if (method === 'POST' && path === '/api/orders') {
    const input = body as unknown as CreateOrderInput
    const pkg = db.PACKAGES.find(p => p.id === input.packageId)
    if (!pkg) throw new ApiError('套餐不存在', 400, 'NO_PACKAGE')
    const subtotal = subtotalOf(pkg, input.photographer, input.guestCount || 1)
    const coupon = db.COUPONS.find(c => c.id === input.couponId)
    const discount = couponDiscount(coupon, subtotal)
    const amounts = calcAmounts(subtotal, discount)
    const order: Order = {
      id: `ord-${seq + 1}`,
      orderNo: nextOrderNo(),
      userId: MOCK_USER.id,
      photographer: input.photographer,
      status: 'pending_deposit',
      serviceType: pkg.serviceType,
      packageId: pkg.id,
      packageName: pkg.name,
      packagePrice: pkg.price,
      guestCount: input.guestCount || 1,
      totalAmount: amounts.total,
      depositAmount: amounts.deposit,
      balanceAmount: amounts.balance,
      discountAmount: amounts.discount,
      paidAmount: 0,
      scheduledDate: input.scheduledDate,
      slotStart: input.slotStart,
      slotEnd: input.slotEnd,
      locationType: input.locationType,
      locationDetail: input.locationDetail,
      contactName: input.contactName,
      contactPhone: input.contactPhone,
      contactWechat: input.contactWechat,
      couponId: input.couponId,
      note: input.note,
      createdAt: todayStr(),
      updatedAt: todayStr(),
    }
    orders = [order, ...orders]
    return order as unknown as T
  }
  if (method === 'POST' && path.endsWith('/pay')) {
    const id = path.replace('/api/orders/', '').replace('/pay', '')
    const order = findOrder(id)
    const stage = str('stage') === 'balance' ? 'balance' : 'deposit'
    const paid = stage === 'balance' ? order.totalAmount : order.depositAmount
    updateStatus(order, stage === 'balance' ? 'delivered' : 'waiting_shoot', {
      paidAmount: paid,
      downloadUrl:
        stage === 'balance' ? 'https://pan.example.com/s/qlin-' + order.orderNo : order.downloadUrl,
    })
    const payParams: PayParams = {
      timeStamp: String(Date.now()),
      nonceStr: 'mock',
      package: `prepay_id=mock_${order.id}`,
      signType: 'RSA',
      paySign: 'mock',
    }
    return payParams as unknown as T
  }
  if (method === 'PATCH' && path.startsWith('/api/orders/')) {
    const id = path.replace('/api/orders/', '')
    return updateStatus(findOrder(id), findOrder(id).status, { ...(body as Partial<Order>) }) as unknown as T
  }
  if (method === 'POST' && path.endsWith('/retouch-confirm')) {
    const id = path.replace('/api/orders/', '').replace('/retouch-confirm', '')
    return updateStatus(findOrder(id), 'pending_balance') as unknown as T
  }

  // ---------- 商家端 ----------
  if (method === 'GET' && path === '/api/admin/orders') {
    const date = q.date ? String(q.date) : ''
    const status = q.status as OrderStatus | undefined
    const list = orders.filter(
      o => (!date || o.scheduledDate === date) && (!status || o.status === status),
    )
    return list as unknown as T
  }
  if (method === 'PATCH' && path.startsWith('/api/admin/orders/')) {
    const id = path.replace('/api/admin/orders/', '')
    const order = findOrder(id)
    const action = str('action')
    if (action === 'mark_shot') return updateStatus(order, 'copying') as unknown as T
    if (action === 'upload_retouch') {
      return updateStatus(order, 'retouch_review', {
        retouchImages: [`https://picsum.photos/seed/retouch-${order.id}/800/1000`],
      }) as unknown as T
    }
    if (action === 'send_delivery') {
      return updateStatus(order, 'delivered', {
        downloadUrl: str('downloadUrl') || order.downloadUrl,
      }) as unknown as T
    }
    if (action === 'confirm_offline_payment') {
      return updateStatus(order, order.status === 'pending_balance' ? 'delivered' : 'waiting_shoot', {
        paidAmount: order.totalAmount,
      }) as unknown as T
    }
    if (action === 'reschedule') return order as unknown as T
    if (action === 'cancel') return updateStatus(order, 'cancelled') as unknown as T
    throw new ApiError('未知操作', 400, 'BAD_ACTION')
  }
  if (method === 'GET' && path === '/api/admin/schedules') {
    const month = String(q.month ?? todayStr().slice(0, 7))
    const photographer = (q.photographer === 'xiaqi' ? 'xiaqi' : 'qinglin') as 'qinglin' | 'xiaqi'
    return db.buildSchedule(month, photographer) as unknown as T
  }
  if (method === 'GET' && path === '/api/admin/photos') {
    return db.PHOTOS as unknown as T
  }
  if (method === 'POST' && path === '/api/admin/photos') {
    const photo = {
      id: `ph-${Date.now()}`,
      url: str('url') || `https://picsum.photos/seed/new-${Date.now()}/750/1000`,
      title: str('title') || '新作品',
      category: str('category') || 'cos',
      ratio: 0.75,
    }
    db.PHOTOS.unshift(photo)
    return photo as unknown as T
  }
  if (method === 'DELETE' && path.startsWith('/api/admin/photos/')) {
    const id = path.replace('/api/admin/photos/', '')
    const index = db.PHOTOS.findIndex(p => p.id === id)
    if (index >= 0) db.PHOTOS.splice(index, 1)
    return { ok: true } as unknown as T
  }

  if (method === 'POST' && path === '/api/bind-phone') {
    // 与后端一致：绑定手机号必须带短信验证码
    if (str('code') !== '1234') throw new ApiError('验证码不正确', 400, 'BAD_CODE')
    return { ...MOCK_USER, phone: str('phone') } as unknown as T
  }

  if (method === 'POST' && path === '/api/feedback') {
    if (!str('content').trim()) throw new ApiError('请填写反馈内容', 400, 'EMPTY_CONTENT')
    return { ok: true } as unknown as T
  }

  throw new ApiError(`mock 未实现：${method} ${path}`, 404, 'MOCK_NOT_FOUND')
}

/** 让演示订单日期始终落在"未来"，避免时间久了看起来像过期数据 */
export function refreshDemoDates(): void {
  orders = orders.map((o, i) => ({ ...o, scheduledDate: addDays(todayStr(), 2 + i * 3) }))
}
