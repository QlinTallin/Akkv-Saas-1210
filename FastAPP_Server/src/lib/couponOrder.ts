import { one } from '../db'
import { ApiError } from '../http'
import { couponDiscount } from './money'
import { todayStr } from './time'

/**
 * 下单/报价时的优惠券校验（唯一实现）。
 *
 * 之前的漏洞：下单只校验「用户领过且没用过 + valid_to 没过期 + target_type 对得上」，
 * 漏了 `active`（下架的券还能用）、`valid_from`（没开始的券能提前用）、
 * `min_amount`（券的说明里有门槛，但代码没拦）以及按套餐的限制。
 * 现在统一在这里判，失败一律 400 COUPON_INVALID 并说清是哪一条不满足。
 */

export interface CouponRow {
  id: string
  type: 'amount' | 'percent'
  value: number
  min_amount: number
  /** DATE 字符串 YYYY-MM-DD */
  valid_from: string | null
  valid_to: string | null
  /** 'all' | 'zhengpian' | 'changzhao' —— 券适用的服务类型 */
  target_type: string
  active: number | boolean
  /** 可选：指定套餐可用。当前库表没有该列，保留给后续「按套系发券」扩展 */
  package_id?: string | null
}

export interface CouponCheckContext {
  /** 券前小计（分） */
  subtotal: number
  /** 本单服务类型：zhengpian / changzhao */
  packageServiceType: string
  /** 本单套餐 id（用于 package_id 定向券） */
  packageId?: string
  /** 用于测试注入的“今天”，默认取服务端 todayStr() */
  today?: string
}

function invalid(reason: string): ApiError {
  return new ApiError(
    400,
    `优惠券不满足使用条件：${reason}。请返回订单确认页重新选择优惠券，` +
      '或去掉优惠后重新提交；如果确认这张券应当可用，请把券名称、领取时间与订单套餐信息发给客服核对。',
    'COUPON_INVALID',
  )
}

/**
 * 纯函数校验 + 计算抵扣金额（分）。任何一条不满足都抛 400 COUPON_INVALID。
 * 返回值为抵扣金额，必然 > 0。
 */
export function assertCouponUsable(coupon: CouponRow, ctx: CouponCheckContext): number {
  const today = ctx.today ?? todayStr()
  const active = coupon.active === 1 || coupon.active === true
  if (!active) throw invalid('这张券已被商家停用（active=0），不能再使用')
  if (coupon.valid_from && String(coupon.valid_from).slice(0, 10) > today) {
    throw invalid(`这张券还没到开始使用日期（${String(coupon.valid_from).slice(0, 10)} 起可用）`)
  }
  if (coupon.valid_to && String(coupon.valid_to).slice(0, 10) < today) {
    throw invalid(`这张券已过期（有效期至 ${String(coupon.valid_to).slice(0, 10)}）`)
  }
  if (coupon.package_id && ctx.packageId && coupon.package_id !== ctx.packageId) {
    throw invalid('这张券只适用于指定套餐，当前订单套餐不在适用范围内')
  }
  if (coupon.target_type !== 'all' && coupon.target_type !== ctx.packageServiceType) {
    throw invalid(`这张券只适用于「${coupon.target_type === 'zhengpian' ? '正片' : '场照'}」，当前订单类型不匹配`)
  }
  if (coupon.min_amount > 0 && ctx.subtotal < coupon.min_amount) {
    throw invalid(
      `订单金额未达到用券门槛（券要求满 ${(coupon.min_amount / 100).toFixed(0)} 元，当前小计 ${(ctx.subtotal / 100).toFixed(0)} 元）`,
    )
  }
  const discount = couponDiscount(
    { id: coupon.id, type: coupon.type, value: coupon.value, minAmount: coupon.min_amount },
    ctx.subtotal,
  )
  if (discount <= 0) throw invalid('这张券在当前订单金额下不产生任何优惠')
  return discount
}

/**
 * 下单链路完整校验：先确认券确实属于该用户且未使用，再查券规则并计算抵扣。
 * 返回 { id, discount }，调用方拿 discount 去 calcAmounts。
 */
export async function loadOrderCoupon(input: {
  couponId: string
  userId: string
  subtotal: number
  packageServiceType: string
  packageId?: string
}): Promise<{ id: string; discount: number }> {
  const uc = await one<{ id: string; status: string; coupon_id: string }>(
    'SELECT id, status, coupon_id FROM user_coupons WHERE user_id = ? AND coupon_id = ? LIMIT 1',
    [input.userId, input.couponId],
  )
  if (!uc) throw ApiError.badRequest('优惠券不存在或不属于当前用户', 'COUPON_NOT_FOUND')
  if (uc.status === 'used') throw ApiError.conflict('这张券已经用过了', 'COUPON_USED')

  const coupon = await one<CouponRow>(
    `SELECT id, type, value, min_amount, valid_from, valid_to, target_type, active
     FROM coupons WHERE id = ? LIMIT 1`,
    [input.couponId],
  )
  if (!coupon) throw ApiError.badRequest('优惠券不存在', 'COUPON_NOT_FOUND')

  const discount = assertCouponUsable(coupon, {
    subtotal: input.subtotal,
    packageServiceType: input.packageServiceType,
    packageId: input.packageId,
  })
  return { id: coupon.id, discount }
}

/**
 * 取消订单时退券（必须在事务内、与本单状态更新同一连接上调用）：
 *   1. user_coupons 恢复 unused；
 *   2. coupons.claimed 减 1，且不低于 0。
 * 旧代码只做了第 1 步，导致券库存永久少一张 —— 商家看到「已领 1/100」却没人用。
 */
export async function refundOrderCoupons(
  conn: { query: (sql: string, params: unknown[]) => Promise<unknown> },
  orderId: string,
): Promise<number> {
  const [rows] = (await conn.query(
    "SELECT id, coupon_id FROM user_coupons WHERE order_id = ? AND status = 'used' FOR UPDATE",
    [orderId],
  )) as unknown as [Array<{ id: string; coupon_id: string }>]

  let refunded = 0
  for (const row of rows ?? []) {
    await conn.query(
      "UPDATE user_coupons SET status = 'unused', used_at = NULL, order_id = NULL WHERE id = ? AND status = 'used'",
      [row.id],
    )
    // 券 id 是全局唯一主键，不需要再按租户过滤；GREATEST 兜底保证不会被减成负数
    await conn.query('UPDATE coupons SET claimed = GREATEST(claimed - 1, 0) WHERE id = ?', [row.coupon_id])
    refunded += 1
  }
  return refunded
}
