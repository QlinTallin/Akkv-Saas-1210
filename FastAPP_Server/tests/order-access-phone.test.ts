import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../src/http'
import { assertOrderAccess, canAccessOrder, type OrderAccessRow, type OrderViewer } from '../src/lib/ownership'

/**
 * 审计第三轮第 2 条：ownership 手机号兜底越权。
 *
 * 修复前 `canAccessOrder` 先看 user_id、不匹配时仍用 contact_phone 兜底，
 * 于是「订单属于 userA / userB 手机号相同（历史脏数据）」时 userB 也能读 userA 的订单。
 * 修复后手机号兜底只在 order.user_id 为空（游客/补录单）时生效；admin 不受限。
 */

const userA: OrderViewer = { id: 'u-a', role: 'customer', photographer: null, phone: '13800000001' }
const userB: OrderViewer = { id: 'u-b', role: 'customer', photographer: null, phone: '13800000001' }
const admin: OrderViewer = { id: 'u-admin', role: 'admin', photographer: null }

function expect404(fn: () => void): void {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof ApiError)
    assert.equal(err.status, 404)
    assert.equal(err.code, 'ORDER_NOT_FOUND')
    return true
  })
}

test('ownership 手机号兜底：订单属于 userA 时 userB 手机号相同也 404（第 2 条核心）', () => {
  const orderOfA: OrderAccessRow = {
    photographer: 'qinglin',
    user_id: userA.id,
    contact_phone: '13800000001',
  }
  // 手机号相同但 user_id 已归属别人：不能兜底
  assert.equal(userA.phone, userB.phone)
  assert.equal(canAccessOrder(userB, orderOfA), false)
  expect404(() => assertOrderAccess(userB, orderOfA))
  // 真正的主人仍然能看
  assert.equal(canAccessOrder(userA, orderOfA), true)
  assertOrderAccess(userA, orderOfA)
})

test('ownership 手机号兜底：user_id 为空 + 手机号相同 → 200（游客/补录单）', () => {
  const guestOrder: OrderAccessRow = { photographer: 'qinglin', user_id: null, contact_phone: '13800000001' }
  assert.equal(canAccessOrder(userB, guestOrder), true)
  assertOrderAccess(userB, guestOrder)
  // user_id 是空字符串/undefined 同样按无主处理
  assert.equal(canAccessOrder(userB, { ...guestOrder, user_id: '' }), true)
  assert.equal(canAccessOrder(userB, { photographer: 'qinglin', user_id: null }), false)
})

test('ownership 手机号兜底：admin 不受限', () => {
  const orderOfA: OrderAccessRow = {
    photographer: 'qinglin',
    user_id: userA.id,
    contact_phone: '13800000001',
  }
  assert.equal(canAccessOrder(admin, orderOfA), true)
  assertOrderAccess(admin, orderOfA)
})
