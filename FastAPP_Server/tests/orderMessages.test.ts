import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../src/http'
import {
  CUSTOMER_MESSAGE_MAX,
  assertCustomerOwnsOrder,
  customerMessageSchema,
  messageStageOf,
  toCustomerMessage,
  toCustomerMessages,
} from '../src/lib/orderMessages'

/**
 * 订单留言（客户侧）的两条底线规则：
 *   1) 客户只能看自己的单 —— 越权必须 403 NOT_ORDER_OWNER；
 *   2) 客户只能拿到 sender/body/createdAt —— created_by 等内部字段不得泄漏。
 * 这两条都是纯函数，不需要数据库即可覆盖。
 */

test('customerMessageSchema：trim 后接受 1–1000 字', () => {
  assert.deepEqual(customerMessageSchema.parse({ body: '  想问问档期  ' }), { body: '想问问档期' })
  assert.equal(customerMessageSchema.parse({ body: '好' }).body, '好')
  assert.equal(customerMessageSchema.parse({ body: 'a'.repeat(CUSTOMER_MESSAGE_MAX) }).body.length, CUSTOMER_MESSAGE_MAX)
})

test('customerMessageSchema：空串 / 全空格 / 超长都拒绝', () => {
  assert.throws(() => customerMessageSchema.parse({ body: '' }))
  assert.throws(() => customerMessageSchema.parse({ body: '   \n  ' }))
  assert.throws(() => customerMessageSchema.parse({ body: 'a'.repeat(CUSTOMER_MESSAGE_MAX + 1) }))
  assert.throws(() => customerMessageSchema.parse({}))
  assert.throws(() => customerMessageSchema.parse({ body: 123 }))
})

test('assertCustomerOwnsOrder：自己的单放行，别人的单一律 403 NOT_ORDER_OWNER', () => {
  assert.doesNotThrow(() => assertCustomerOwnsOrder('order-owner', { id: 'order-owner' }))

  let thrown: unknown
  try {
    assertCustomerOwnsOrder('order-owner', { id: 'someone-else' })
  } catch (e) {
    thrown = e
  }
  assert.ok(thrown instanceof ApiError)
  assert.equal((thrown as ApiError).status, 403)
  assert.equal((thrown as ApiError).code, 'NOT_ORDER_OWNER')
})

test('toCustomerMessage：客户视角只回 sender/body/createdAt，不泄漏 created_by', () => {
  const view = toCustomerMessage({
    sender: 'studio',
    body: '试修图已上传',
    created_at: '2026-12-06 17:15:04.123',
    // 即使行里带了内部字段，也不能出现在返回里
    created_by: 'user-internal-id',
    id: 'msg-id',
    stage: 'retouch',
  } as never)
  assert.deepEqual(view, {
    sender: 'studio',
    body: '试修图已上传',
    createdAt: '2026-12-06 17:15:04.123',
  })
  assert.equal(Object.keys(view).length, 3)
})

test('toCustomerMessage：sender 只有 customer/studio 两种，异常值按 customer 处理', () => {
  assert.equal(toCustomerMessage({ sender: 'customer', body: 'x', created_at: 't' }).sender, 'customer')
  assert.equal(toCustomerMessage({ sender: 'studio', body: 'x', created_at: 't' }).sender, 'studio')
  assert.equal(toCustomerMessage({ sender: 'system', body: 'x', created_at: 't' }).sender, 'customer')
})

test('toCustomerMessages：保持服务端返回顺序（按 created_at 升序）', () => {
  const views = toCustomerMessages([
    { sender: 'customer', body: '第一句', created_at: '2026-12-06 10:00:00' },
    { sender: 'studio', body: '第二句', created_at: '2026-12-06 10:05:00' },
  ])
  assert.deepEqual(
    views.map((v) => v.body),
    ['第一句', '第二句'],
  )
})

test('messageStageOf：订单状态映射到留言阶段', () => {
  assert.equal(messageStageOf('pending_deposit'), 'brief')
  for (const status of ['waiting_shoot', 'copying', 'copied', 'selecting']) {
    assert.equal(messageStageOf(status), 'shoot', status)
  }
  for (const status of ['retouch_review', 'pending_balance']) {
    assert.equal(messageStageOf(status), 'retouch', status)
  }
  for (const status of ['pending_delivery', 'completed', 'cancelled']) {
    assert.equal(messageStageOf(status), 'deliver', status)
  }
})
