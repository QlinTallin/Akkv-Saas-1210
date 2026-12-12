/**
 * 审计第 9、10 条（P2）：券开始日期 & 下单券校验。
 *
 * 修复前：
 *   · 领券只判 valid_to，没判 valid_from —— 活动没开始就能领、能囤；
 *   · 下单只判「本人领过且未用 + valid_to + target_type」，漏了 active（下架的券还能用）、
 *     valid_from、min_amount 门槛和按套餐定向。
 *
 * 修复后：下单/报价统一走 lib/couponOrder.ts 的 assertCouponUsable（纯函数，可测），
 * 任一条件不满足 → 400 COUPON_INVALID 并说清哪一条；领券/核销未开始 → 409 COUPON_NOT_STARTED。
 * 本测试覆盖纯函数 + 路由接线（本机没有 MySQL）。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { assertCouponUsable, type CouponRow } from '../src/lib/couponOrder'

function read(file: string): string {
  let dir = process.cwd()
  for (let i = 0; i < 5; i += 1) {
    try {
      return readFileSync(path.join(dir, file), 'utf8')
    } catch {
      dir = path.dirname(dir)
    }
  }
  throw new Error(`找不到 ${file}`)
}

const couponsRoute = read('src/routes/coupons.ts')
const ordersRoute = read('src/routes/orders.ts')

/** 固定“今天”，避免测试随系统时间漂移 */
const TODAY = '2026-06-15'

function coupon(over: Partial<CouponRow> = {}): CouponRow {
  return {
    id: 'coupon-1',
    type: 'amount',
    value: 3000,
    min_amount: 0,
    valid_from: '2026-06-01',
    valid_to: '2026-06-30',
    target_type: 'all',
    active: 1,
    ...over,
  }
}

function ctx(over: Partial<{ subtotal: number; packageServiceType: string; packageId: string }> = {}) {
  return {
    subtotal: 23800,
    packageServiceType: 'zhengpian',
    packageId: 'pkg-zp-1',
    today: TODAY,
    ...over,
  }
}

interface CaughtError {
  status?: number
  code?: string
  message?: string
}

function catchError(fn: () => unknown): CaughtError {
  try {
    fn()
  } catch (e) {
    return e as CaughtError
  }
  throw new Error('预期抛错，但函数正常返回了')
}

test('券未开始 → 400 COUPON_INVALID（message 说明还没到开始使用日期）', () => {
  const err = catchError(() => assertCouponUsable(coupon({ valid_from: '2026-07-01' }), ctx()))
  assert.equal(err.code, 'COUPON_INVALID')
  assert.equal(err.status, 400)
  assert.match(err.message ?? '', /还没到开始使用日期/)
  assert.match(err.message ?? '', /2026-07-01/)
})

test('券已过期 → 400 COUPON_INVALID（message 说明有效期到哪天）', () => {
  const err = catchError(() => assertCouponUsable(coupon({ valid_to: '2026-06-01' }), ctx()))
  assert.equal(err.code, 'COUPON_INVALID')
  assert.match(err.message ?? '', /已过期/)
  assert.match(err.message ?? '', /2026-06-01/)
})

test('券已停用 → 400 COUPON_INVALID（active=0 不能再用）', () => {
  const err = catchError(() => assertCouponUsable(coupon({ active: 0 }), ctx()))
  assert.equal(err.code, 'COUPON_INVALID')
  assert.match(err.message ?? '', /停用/)
  // 领券侧只查 active=1 的券，下架的券连领都领不到 → 404 COUPON_NOT_FOUND
  assert.match(couponsRoute, /SELECT \* FROM coupons WHERE id = \? AND active = 1 AND tenant_id = \? FOR UPDATE/)
})

test('券不适用套餐 → 400 COUPON_INVALID（正片券不能用于场照，反之亦然）', () => {
  const err = catchError(() =>
    assertCouponUsable(coupon({ target_type: 'zhengpian' }), ctx({ packageServiceType: 'changzhao' })),
  )
  assert.equal(err.code, 'COUPON_INVALID')
  assert.match(err.message ?? '', /只适用于/)
  assert.match(err.message ?? '', /正片/)
})

test('券按套餐定向：package_id 不匹配 → 400 COUPON_INVALID', () => {
  const err = catchError(() =>
    assertCouponUsable(coupon({ package_id: 'pkg-other' }), ctx({ packageId: 'pkg-zp-1' })),
  )
  assert.equal(err.code, 'COUPON_INVALID')
  assert.match(err.message ?? '', /指定套餐/)
})

test('未达门槛 → 400 COUPON_INVALID（message 写清券门槛与当前小计）', () => {
  const err = catchError(() => assertCouponUsable(coupon({ min_amount: 30000 }), ctx({ subtotal: 23800 })))
  assert.equal(err.code, 'COUPON_INVALID')
  assert.match(err.message ?? '', /门槛/)
  assert.match(err.message ?? '', /300 元/)
  assert.match(err.message ?? '', /238 元/)
})

test('券可用时返回抵扣金额（分）：立减 / 折扣各一条', () => {
  assert.equal(assertCouponUsable(coupon(), ctx()), 3000)
  // 88 折 = 抵掉 12%：23800 × 12% = 2856
  assert.equal(assertCouponUsable(coupon({ type: 'percent', value: 88 }), ctx()), 2856)
  // 有效期当天（含边界）仍可用
  assert.equal(assertCouponUsable(coupon({ valid_from: TODAY, valid_to: TODAY }), ctx()), 3000)
  // 折扣券在低价订单上抵 0 元 → 也要拒，不能“用券但没优惠”
  const err = catchError(() => assertCouponUsable(coupon({ type: 'percent', value: 100, min_amount: 0 }), ctx()))
  assert.equal(err.code, 'COUPON_INVALID')
})

test('下单链路改为统一校验：不再有本地 valid_to / min_amount 的旧分支', () => {
  assert.match(ordersRoute, /const checked = await loadOrderCoupon\(\{/)
  assert.match(ordersRoute, /discount = checked\.discount/)
  assert.match(ordersRoute, /usedCouponId = checked\.id/)
  // 旧的、容易漏条件的本地校验代码必须消失
  for (const legacy of ['COUPON_THRESHOLD', 'COUPON_APPLICABLE', 'couponDiscount(']) {
    assert.equal(ordersRoute.includes(legacy), false, `旧的本地券校验残留：${legacy}`)
  }
})
