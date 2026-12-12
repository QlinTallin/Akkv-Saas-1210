/**
 * 金额与优惠计算 —— 服务端唯一一份。
 *
 * 铁律：金额单位一律「分」的整数，本文件里不出现小数与 toFixed。
 * 前端 `FastAPP_New/src/shared/pricing.ts` 是同一套规则的镜像；
 * 但**下单时一律以本文件的结论为准**，前端算的只用于展示。
 */

export interface DepositRule {
  /** 定金比例，0.3 = 30% */
  rate: number
  /** 定金下限（分） */
  minDepositCents: number
}

export const DEFAULT_DEPOSIT_RULE: DepositRule = {
  rate: 0.3,
  // 下限默认 0：定金只由比例决定。特惠单/小额单如果比例算出 < 1 元，就按「全款」收，
  // 而不是硬凑一个下限（用户 2026-12-06 决定去掉 50 元下限）。
  minDepositCents: 0,
}

/**
 * 把 `settings.payment`（或任意来源的 JSON）解析成定金规则。
 * 服务端只认这里：后台改比例后所有入口（下单 / 补尾款 / 站点报价）一起变。
 * 坏数据不抛错，回落到默认 30%、无下限，避免因为运营填错格式导致下单全挂。
 */
export function depositRuleFrom(raw: unknown): DepositRule {
  let value = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      value = null
    }
  }
  const obj = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const rawRate = obj.depositRate ?? (obj as Record<string, unknown>).rate
  const rawMin = obj.minDepositCents
  const rate = typeof rawRate === 'number' && Number.isFinite(rawRate) ? rawRate : DEFAULT_DEPOSIT_RULE.rate
  const minDepositCents =
    typeof rawMin === 'number' && Number.isFinite(rawMin) ? Math.max(0, Math.round(rawMin)) : DEFAULT_DEPOSIT_RULE.minDepositCents
  return {
    rate: Math.min(1, Math.max(0, rate)),
    minDepositCents,
  }
}

/** 取某摄影师对某套餐的单价（分）。有差异价时用差异价。 */
export function unitPrice(
  pkg: { price: number; priceXiaqi?: number | null },
  photographer: string,
): number {
  if (photographer === 'xiaqi' && pkg.priceXiaqi !== null && pkg.priceXiaqi !== undefined) {
    return pkg.priceXiaqi
  }
  return pkg.price
}

/** 小计：团片按人数乘，其它按单价 */
export function subtotalOf(
  pkg: { price: number; priceXiaqi?: number | null; perPerson?: boolean },
  photographer: string,
  guestCount: number,
): number {
  const unit = unitPrice(pkg, photographer)
  const count = Math.max(1, Math.floor(guestCount) || 1)
  return pkg.perPerson ? unit * count : unit
}

/**
 * 券能抵多少（分）。
 * - amount：直接立减，但不超过小计
 * - percent：value=88 表示 88 折，即抵掉 12%
 * - 未达门槛返回 0（调用方据此报"未满足门槛"，而不是静默给 0）
 */
export function couponDiscount(
  coupon: { id?: string; type: 'amount' | 'percent'; value: number; minAmount: number },
  subtotal: number,
): number {
  if (subtotal <= 0) return 0
  if (coupon.minAmount > 0 && subtotal < coupon.minAmount) return 0

  if (coupon.type === 'amount') {
    return Math.min(Math.max(0, Math.round(coupon.value)), subtotal)
  }

  const percent = Math.min(100, Math.max(0, coupon.value))
  return Math.max(0, Math.round((subtotal * (100 - percent)) / 100))
}

export interface OrderAmounts {
  /** 应收合计（已扣优惠） */
  total: number
  discount: number
  deposit: number
  balance: number
}

/**
 * 定金的取整规则和老系统一致：先按比例算出金额，再四舍五入到「元」，
 * 避免出现 ¥71.43 这种让客户和商家都算不清的定金。
 */
export function calcAmounts(subtotal: number, discount = 0, rule: DepositRule = DEFAULT_DEPOSIT_RULE): OrderAmounts {
  const safeSubtotal = Math.max(0, Math.round(subtotal))
  const safeDiscount = Math.min(Math.max(0, Math.round(discount)), safeSubtotal)
  const total = safeSubtotal - safeDiscount

  const rate = Math.min(1, Math.max(0, rule.rate))
  const rawDeposit = Math.round((total * rate) / 100) * 100
  const deposit = Math.min(total, Math.max(rule.minDepositCents, rawDeposit))
  const balance = total - deposit

  return { total, discount: safeDiscount, deposit, balance }
}
