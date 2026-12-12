import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../src/http'
import { assertOrderAccess, canAccessOrder, type OrderAccessRow, type OrderViewer } from '../src/lib/ownership'

/**
 * 审计第 1 条：订单详情越权。
 *
 * 修复前 GET /api/orders/:id 只校验了"客户是不是本人"，任何摄影师都能读任何单
 * （photographer 账号直接走 isMerchant 分支放行）；admin 端的详情虽然用了
 * assertOwnOrder，但客户侧越权是真实存在的。现在统一走 assertOrderAccess：
 *   - 越权返回 404（不是 403），避免用状态码探测订单是否存在。
 */

const admin: OrderViewer = { id: 'u-admin', role: 'admin', photographer: null }
const qinglin: OrderViewer = { id: 'u-qinglin', role: 'photographer', photographer: 'qinglin' }
const xiaqi: OrderViewer = { id: 'u-xiaqi', role: 'photographer', photographer: 'xiaqi' }
const unbound: OrderViewer = { id: 'u-unbound', role: 'photographer', photographer: null }
const customer: OrderViewer = { id: 'u-cust', role: 'customer', photographer: null, phone: '13800000001' }
const otherCustomer: OrderViewer = { id: 'u-cust2', role: 'customer', photographer: null, phone: '13800000002' }

const orderOfQinglin: OrderAccessRow = {
  photographer: 'qinglin',
  user_id: 'u-cust',
  contact_phone: '13800000001',
}

function expect404(fn: () => void): void {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof ApiError)
    assert.equal(err.status, 404)
    assert.equal(err.code, 'ORDER_NOT_FOUND')
    return true
  })
}

test('订单归属：admin 不限摄影师与客户', () => {
  assert.equal(canAccessOrder(admin, orderOfQinglin), true)
  assert.equal(canAccessOrder(admin, { photographer: 'xiaqi', user_id: null }), true)
})

test('订单归属：摄影师只能看自己负责的单（审计第 1 条核心）', () => {
  assert.equal(canAccessOrder(qinglin, orderOfQinglin), true)
  // 修复前这里返回 true（isMerchant 直接放行），现在必须是 404
  expect404(() => assertOrderAccess(xiaqi, orderOfQinglin))
  // 摄影师账号没绑定摄影师：不能因为"角色是摄影师"就放行
  expect404(() => assertOrderAccess(unbound, orderOfQinglin))
})

test('订单归属：客户按 user_id 认领，补录单按手机号兜底', () => {
  assert.equal(canAccessOrder(customer, orderOfQinglin), true)
  // 老补录单 user_id 为空，客户手机号能对上也要能看
  assert.equal(canAccessOrder(customer, { photographer: 'qinglin', user_id: null, contact_phone: '13800000001' }), true)
  expect404(() => assertOrderAccess(otherCustomer, orderOfQinglin))
  expect404(() => assertOrderAccess({ ...customer, phone: null }, { photographer: 'qinglin', user_id: null }))
})

test('订单归属：越权统一 404，不返回 403（防探测订单是否存在）', () => {
  try {
    assertOrderAccess(otherCustomer, orderOfQinglin)
    assert.fail('应当抛错')
  } catch (err) {
    assert.ok(err instanceof ApiError)
    assert.equal(err.status, 404)
    assert.notEqual(err.status, 403)
  }
})
