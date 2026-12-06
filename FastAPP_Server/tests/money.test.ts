/**
 * 纯函数测试：金额、定金、优惠、状态机。
 *
 * 为什么先测这两个文件：它们不碰数据库、不碰 HTTP，但决定了收多少钱和
 * 订单能走到哪一步。这两处错了，其它地方写得再好也没用。
 *
 * 跑：npm test
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calcAmounts, couponDiscount, subtotalOf, unitPrice } from '../src/lib/money'
import { assertTransition, canCancel, isTerminal } from '../src/lib/order-status'

test('单价：有差异价时用夏七的价格，没有就用统一价', () => {
  assert.equal(unitPrice({ price: 23800, priceXiaqi: 26800 }, 'qinglin'), 23800)
  assert.equal(unitPrice({ price: 23800, priceXiaqi: 26800 }, 'xiaqi'), 26800)
  assert.equal(unitPrice({ price: 23800, priceXiaqi: null }, 'xiaqi'), 23800)
})

test('小计：团片按人数乘，正片不乘', () => {
  const group = { price: 8800, perPerson: true }
  assert.equal(subtotalOf(group, 'qinglin', 5), 44000)
  // 人数传 0 / 负数时兜底成 1，不能算出 0 元订单
  assert.equal(subtotalOf(group, 'qinglin', 0), 8800)
  assert.equal(subtotalOf({ price: 23800 }, 'qinglin', 3), 23800)
})

test('优惠：立减不超过小计，折扣按百分比', () => {
  assert.equal(couponDiscount({ type: 'amount', value: 3000, minAmount: 0 }, 23800), 3000)
  // 立减 500 元但订单只有 100 元 → 最多抵 100 元，不能变成负数
  assert.equal(couponDiscount({ type: 'amount', value: 50000, minAmount: 0 }, 10000), 10000)
  // 88 折 = 抵掉 12%
  assert.equal(couponDiscount({ type: 'percent', value: 88, minAmount: 0 }, 23800), 2856)
  // 未达门槛返回 0（调用方据此报错，而不是静默免单）
  assert.equal(couponDiscount({ type: 'amount', value: 3000, minAmount: 30000 }, 23800), 0)
})

test('定金：30% 取整到元，不设下限（下限 0，由店长比例决定）', () => {
  // 238 元 × 30% = 71.4 → 71 元
  assert.deepEqual(calcAmounts(23800), { total: 23800, discount: 0, deposit: 7100, balance: 16700 })
  // 小额订单：50 元 × 30% = 15 元，就收 15 元（2026-12-06 决定去掉 50 元下限）
  assert.equal(calcAmounts(5000).deposit, 1500)
  // 比例 100% 时定金 = 全款（特惠单常见）
  assert.equal(calcAmounts(5000, 0, { rate: 1, minDepositCents: 0 }).deposit, 5000)
  // 先优惠再算定金
  const withCoupon = calcAmounts(23800, 3000)
  assert.equal(withCoupon.total, 20800)
  assert.equal(withCoupon.deposit + withCoupon.balance, withCoupon.total)
})

test('状态机：合法迁移通过，非法迁移抛 409', () => {
  // 八态主干：定金 → 拍摄 → 拷贝 → 拷贝完成 → 选图 → 试修确认 → 尾款 → 已交付
  assert.doesNotThrow(() => assertTransition('pending_deposit', 'waiting_shoot', 'merchant'))
  assert.doesNotThrow(() => assertTransition('pending_deposit', 'waiting_shoot', 'system'))
  assert.doesNotThrow(() => assertTransition('waiting_shoot', 'copying', 'merchant'))
  assert.doesNotThrow(() => assertTransition('copying', 'copied', 'merchant'))
  assert.doesNotThrow(() => assertTransition('copied', 'selecting', 'merchant'))
  assert.doesNotThrow(() => assertTransition('selecting', 'retouch_review', 'merchant'))
  // 跳过选图直接进试修，是允许的（摄影自己选图的那种客户）
  assert.doesNotThrow(() => assertTransition('copied', 'retouch_review', 'merchant'))
  assert.doesNotThrow(() => assertTransition('retouch_review', 'pending_balance', 'customer'))
  assert.doesNotThrow(() => assertTransition('pending_balance', 'delivered', 'merchant'))
  // 客户不能自己把订单标成"已付定金"——没收到钱就是没收到
  assert.throws(() => assertTransition('pending_deposit', 'waiting_shoot', 'customer'))
  // 不能跳步：没付定金不能直接交付
  assert.throws(() => assertTransition('pending_deposit', 'delivered', 'merchant'))
  // 拷贝完成只能商家点（那是他电脑上的事）
  assert.throws(() => assertTransition('copying', 'copied', 'customer'))
  // 终态不能再动
  assert.throws(() => assertTransition('delivered', 'pending_balance', 'merchant'))
})

test('终态与可取消', () => {
  assert.equal(isTerminal('delivered'), true)
  assert.equal(isTerminal('cancelled'), true)
  assert.equal(isTerminal('waiting_shoot'), false)
  assert.equal(canCancel('waiting_shoot'), true)
  assert.equal(canCancel('delivered'), false)
})
