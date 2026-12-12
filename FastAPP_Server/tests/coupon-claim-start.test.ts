/**
 * 审计第 9 条（P2）：券开始日期。
 *
 * 修复前：领券 / 核销只判 valid_to，活动没开始就能领、能囤。
 * 修复后：valid_from 未到 → 409 COUPON_NOT_STARTED（领与核销都拦），
 * 且判断必须在扣库存之前，避免「没开始就先把券领走」。
 *
 * 本机没有 MySQL，这里断言路由源码的接线顺序。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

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

test('领券：valid_from 未到 → 409 COUPON_NOT_STARTED（领与核销都拦）', () => {
  const claimAt = couponsRoute.indexOf("'/:id/claim'")
  const redeemAt = couponsRoute.indexOf("'/redeem'")
  assert.ok(claimAt > 0 && redeemAt > 0)

  for (const [label, start] of [
    ['领券', claimAt],
    ['核销', redeemAt],
  ] as const) {
    const segment = couponsRoute.slice(start, start + 4000)
    assert.match(segment, /coupon\.valid_from && coupon\.valid_from > todayStr\(\)/, `${label}必须判开始日期`)
    assert.match(segment, /'COUPON_NOT_STARTED'/, `${label}必须返回 COUPON_NOT_STARTED`)
    assert.match(segment, /优惠券还没到开始领取时间/, `${label} message 需说明未开始`)
  }
  // 开始日期判断必须在扣库存 / 写 user_coupons 之前：避免「没开始就先把券领走」
  const claimSegment = couponsRoute.slice(claimAt, claimAt + 4000)
  assert.ok(
    claimSegment.indexOf('COUPON_NOT_STARTED') < claimSegment.indexOf('UPDATE coupons SET claimed = claimed + 1'),
    'valid_from 判断必须先于 atomic 扣库存',
  )
})
