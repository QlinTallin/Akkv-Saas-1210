import type { Coupon, PhotoPackage, Photographer } from './types'

/**
 * 金额与优惠计算 —— 纯函数，单位统一为「分」。
 * 老系统这一块散落在页面、触发器、Edge Function 三处，且用「元」的 integer，
 * 导致同一单在小程序端和商家端显示不同金额。现在只有这一份实现。
 */

/** 定金比例：30%（默认值；实际比例以服务端 /api/site/quote 下发为准） */
export const DEPOSIT_RATE = 0.3
/** 定金下限：默认 0（与服务端 lib/money.ts 的 DEFAULT_DEPOSIT_RULE 保持一致，无 50 元下限） */
export const MIN_DEPOSIT_CENTS = 0

/** 单份价格（团片按人数，其余按套餐价；摄影师差异价优先） */
export function unitPrice(pkg: PhotoPackage, photographer: Photographer): number {
  return pkg.priceByPhotographer?.[photographer] ?? pkg.price
}

export function subtotalOf(pkg: PhotoPackage, photographer: Photographer, guestCount: number): number {
  const unit = unitPrice(pkg, photographer)
  const count = pkg.perPerson ? Math.max(1, guestCount) : 1
  return unit * count
}

/** 优惠券能减多少（分）。不满足门槛返回 0 */
export function couponDiscount(coupon: Coupon | undefined, subtotal: number): number {
  if (!coupon) return 0
  if (coupon.used) return 0
  if (coupon.minAmount > 0 && subtotal < coupon.minAmount) return 0
  if (coupon.type === 'amount') return Math.min(coupon.value, subtotal)
  // percent: value=88 表示打 88 折
  const rate = Math.max(0, Math.min(100, coupon.value)) / 100
  return Math.round(subtotal * (1 - rate))
}

export interface AmountBreakdown {
  subtotal: number
  discount: number
  total: number
  deposit: number
  balance: number
}

export interface DepositRule {
  /** 定金比例，0.3 = 30% */
  rate: number
  /** 定金下限（分） */
  minDepositCents: number
}

/** 定金默认规则（后端 `config.payment` 未下发时使用） */
export const DEFAULT_DEPOSIT_RULE: DepositRule = {
  rate: DEPOSIT_RATE,
  minDepositCents: MIN_DEPOSIT_CENTS,
}

/** 由小计 + 优惠算出应付、定金、尾款（定金按角取整，避免出现 0.3 元的零头） */
export function calcAmounts(
  subtotal: number,
  discount = 0,
  rule: DepositRule = DEFAULT_DEPOSIT_RULE,
): AmountBreakdown {
  // 与后端 lib/money.ts 的 calcAmounts 保持逐分一致（含优惠不超过小计的钳制），
  // 这样接口不可用时的本地兜底与 /api/site/quote 算出来的数字完全相同。
  const safeSubtotal = Math.max(0, Math.round(subtotal))
  const safeDiscount = Math.min(Math.max(0, Math.round(discount)), safeSubtotal)
  const total = safeSubtotal - safeDiscount
  const rate = Math.min(1, Math.max(0, rule.rate))
  const rawDeposit = Math.round((total * rate) / 100) * 100
  const deposit = Math.min(total, Math.max(rule.minDepositCents, rawDeposit))
  return { subtotal: safeSubtotal, discount: safeDiscount, total, deposit, balance: total - deposit }
}

/** 老库把金额存成「元」的 integer，迁移时统一 ×100 —— 这里给迁移脚本复用 */
export function yuanToCents(yuan: number): number {
  return Math.round((yuan ?? 0) * 100)
}

export function centsToYuan(cents: number): number {
  return Math.round((cents ?? 0) / 100)
}
