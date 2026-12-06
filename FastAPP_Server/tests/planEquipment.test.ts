import assert from 'node:assert/strict'
import test from 'node:test'
import { clampQty, PLAN_EQ_BODY } from '../src/lib/planEquipment'

/**
 * 2026-12-06 真机问题 `planId: Required`：
 * 桌面已按新契约只发 items（后端自己找/建 studio_plan），后端还要求 planId。
 * 这里锁住新契约的解析形状，避免以后又把它加回必填。
 */

const EQ = 'a'.repeat(26)
const PLAN = 'p'.repeat(26)

test('plan/equipment：只发 items 也能解析（planId 不再是必填）', () => {
  const body = PLAN_EQ_BODY.parse({ items: [{ equipmentId: EQ, qty: 2 }] })
  assert.equal(body.planId, undefined)
  assert.equal(body.items.length, 1)
  assert.equal(body.items[0].role, 'must') // role 默认 must
  assert.equal(body.items[0].qty, 2)
})

test('老客户端仍可传 planId（26 位）：传了就带上，长度不对直接拒', () => {
  const body = PLAN_EQ_BODY.parse({ planId: PLAN, items: [{ customLabel: '备用电池 x2', role: 'spare' }] })
  assert.equal(body.planId, PLAN)
  assert.equal(body.items[0].role, 'spare')
  assert.throws(() => PLAN_EQ_BODY.parse({ planId: 'too-short', items: [] }))
  assert.throws(() => PLAN_EQ_BODY.parse({ planId: 'x'.repeat(27), items: [] }))
})

test('items 上限 40 件；qty 字符串会被转成数字', () => {
  assert.throws(() =>
    PLAN_EQ_BODY.parse({ items: Array.from({ length: 41 }, (_, i) => ({ customLabel: `灯${i}` })) }),
  )
  assert.equal(PLAN_EQ_BODY.parse({ items: [{ customLabel: '灯', qty: '3' }] }).items[0].qty, 3)
})

test('clampQty：1–99 夹取，非法按 1', () => {
  assert.equal(clampQty(undefined), 1)
  assert.equal(clampQty('abc'), 1)
  assert.equal(clampQty(Number.NaN), 1)
  assert.equal(clampQty(0), 1)
  assert.equal(clampQty(-5), 1)
  assert.equal(clampQty(100), 99)
  assert.equal(clampQty(2.9), 2)
})
