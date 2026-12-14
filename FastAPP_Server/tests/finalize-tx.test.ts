import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import express from 'express'

/**
 * 审计第三轮第 5 条：完单（POST /api/admin/orders/:id/finalize）必须事务化。
 *
 * 之前是「先 UPDATE 状态 → 再写 order_logs → 再删 order_messages / 清 order_plans」，
 * 后面任何一步失败都会留下「已交付但没有日志 / 没有清理」的不一致。
 * 现在状态 CAS + order_logs + 清理包在同一个 `tx()` 里，任何一步抛错整体回滚。
 *
 * 本机没有 MySQL，用 tests/support/fakeDb 的假库跑真路由；fakeDb 的 `tx()` 在回调
 * 抛错时把 state 还原，正好用来证明「回滚合同」。
 */

type AnyRow = Record<string, any>

let db: ReturnType<typeof import('./support/fakeDb')['installFakeDb']>
let adminRouter: typeof import('../src/routes/admin')['adminRouter']
let signToken: typeof import('../src/auth')['signToken']
let errorHandler: typeof import('../src/http')['errorHandler']

const ORDER_ID = 'o'.repeat(26)
const ADMIN_ID = 'admin1'

/** 一个字段齐全的待付尾款订单，外链交付，已结清 */
function orderRow(over: AnyRow = {}): AnyRow {
  return {
    id: ORDER_ID,
    order_no: 'SO20261214001',
    user_id: 'u'.repeat(26),
    photographer: 'p'.repeat(26),
    status: 'pending_balance',
    service_type: 'photo',
    package_id: 'pkg1',
    package_name: '标准套餐',
    package_price: 10000,
    guest_count: 2,
    total_amount: 10000,
    deposit_amount: 5000,
    balance_amount: 5000,
    discount_amount: 0,
    paid_amount: 10000,
    scheduled_date: '2026-12-20',
    slot_start: '09:00',
    slot_end: '11:00',
    duration_min: 120,
    location_type: 'studio',
    location_detail: '影棚 A',
    contact_name: '张三',
    contact_phone: '13800000000',
    contact_wechat: null,
    coupon_id: null,
    download_url: null,
    site_map_url: null,
    retouch_images: [],
    note: null,
    created_at: '2026-12-01 10:00:00',
    updated_at: '2026-12-01 10:00:00',
    ...over,
  }
}

function defaultState(over: AnyRow = {}): AnyRow {
  return {
    users: {
      [ADMIN_ID]: { id: ADMIN_ID, role: 'admin', photographer: null, phone: null, is_guest: 0, disabled: 0 },
    },
    orders: [orderRow()],
    order_messages: [
      { id: 'm1', order_id: ORDER_ID },
      { id: 'm2', order_id: ORDER_ID },
    ],
    order_plans: [{ order_id: ORDER_ID, note: '完单后应清掉' }],
    order_logs: [] as AnyRow[],
    /** failOn: 'log' | 'messages' 模拟对应步骤抛错；conflict: true 模拟 CAS 抢跑 */
    failOn: null as string | null,
    conflict: false,
    ...over,
  }
}

function reset(over: AnyRow = {}): AnyRow {
  for (const k of Object.keys(db.state)) delete db.state[k]
  Object.assign(db.state, structuredClone(defaultState(over)))
  db.resetHandlers()
  db.txCounts.committed = 0
  db.txCounts.rolledBack = 0

  db.on(/FROM users WHERE id = \? LIMIT 1/, (_sql, params) => {
    const row = db.state.users[params[0] as string]
    return row ? [row] : []
  })
  db.on(/FROM orders WHERE id = \? AND tenant_id = \? LIMIT 1/, (_sql, params) => {
    const row = db.state.orders.find((o: AnyRow) => o.id === params[0])
    // 和真 MySQL 一样返回"副本"：后续 UPDATE 改的是 state，不会悄悄改掉路由手里的旧行
    return row ? [structuredClone(row)] : []
  })
  db.on(/UPDATE orders SET status = 'delivered'/, (_sql, params) => {
    const order = db.state.orders.find((o: AnyRow) => o.id === params[1])
    if (!order) return { affectedRows: 0 }
    // CAS 抢跑：订单刚被别处改过
    if (db.state.conflict || order.status !== params[3]) return { affectedRows: 0 }
    order.status = 'delivered'
    order.download_url = params[0]
    order.delivered_at = '2026-12-14 18:00:00'
    order.finalized_at = '2026-12-14 18:00:00'
    return { affectedRows: 1, insertId: 0, changedRows: 1 }
  })
  db.on(/DELETE FROM order_messages WHERE order_id = \?/, (_sql) => {
    if (db.state.failOn === 'messages') throw new Error('模拟清理 order_messages 失败')
    const n = db.state.order_messages.length
    db.state.order_messages = []
    return { affectedRows: n }
  })
  db.on(/UPDATE order_plans SET note = NULL WHERE order_id = \?/, () => {
    for (const p of db.state.order_plans) p.note = null
    return { affectedRows: db.state.order_plans.length }
  })
  db.on(/INSERT INTO order_logs/, (_sql, params) => {
    if (db.state.failOn === 'log') throw new Error('模拟 order_logs 写入失败')
    db.state.order_logs.push({
      id: params[0],
      order_id: params[1],
      action: params[2],
      actor_id: params[3],
      payload: params[4],
    })
    return { affectedRows: 1, insertId: 0 }
  })
  return db.state
}

before(() => {
  // 先装假库，再 require 业务模块（模块加载时拿到的 src/db 就是假的）
  const { installFakeDb } = require('./support/fakeDb') as typeof import('./support/fakeDb')
  db = installFakeDb(defaultState())
  adminRouter = (require('../src/routes/admin') as typeof import('../src/routes/admin')).adminRouter
  signToken = (require('../src/auth') as typeof import('../src/auth')).signToken
  errorHandler = (require('../src/http') as typeof import('../src/http')).errorHandler
})

async function postFinalize(body: AnyRow = { downloadUrl: 'https://pan.example.com/s/abc' }) {
  const app = express()
  app.use(express.json())
  app.use('/api/admin', adminRouter)
  app.use(errorHandler)
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  try {
    const token = signToken({ id: ADMIN_ID, role: 'admin', photographer: null, phone: null, isGuest: false })
    const res = await fetch(`${base}/api/admin/orders/${ORDER_ID}/finalize`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const json = (await res.json()) as AnyRow
    return { status: res.status, json }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

test('完单事务：正常路径 → 状态 delivered、finalize 日志、清理在同一事务提交', async () => {
  reset()
  const { status, json } = await postFinalize()

  assert.equal(status, 200)
  assert.equal(json.data.status, 'delivered')
  const order = db.state.orders[0]
  assert.equal(order.status, 'delivered')
  assert.equal(order.download_url, 'https://pan.example.com/s/abc')
  assert.equal(db.state.order_messages.length, 0)
  assert.equal(db.state.order_plans[0].note, null)
  assert.equal(db.state.order_logs.length, 1)
  const log = db.state.order_logs[0]
  assert.equal(log.action, 'finalize')
  assert.equal(log.actor_id, ADMIN_ID)
  const payload = JSON.parse(String(log.payload))
  assert.equal(payload.prevStatus, 'pending_balance')
  assert.equal(payload.deliveredBy, 'external')
  assert.equal(payload.purgedMessages, 2)
  assert.equal(db.txCounts.committed, 1)
  assert.equal(db.txCounts.rolledBack, 0)
})

test('完单事务：日志写入抛错 → 状态回滚为 pending_balance（不会「已交付但没有日志」）', async () => {
  reset({ failOn: 'log' })
  const { status } = await postFinalize()

  assert.equal(status, 500)
  const order = db.state.orders[0]
  assert.equal(order.status, 'pending_balance', '日志写失败时状态必须回滚')
  assert.equal(order.download_url, null, '交付链接也必须回滚')
  assert.equal(db.state.order_logs.length, 0)
  assert.equal(db.state.order_messages.length, 2, '清理也要回滚')
  assert.equal(db.state.order_plans[0].note, '完单后应清掉')
  assert.equal(db.txCounts.rolledBack, 1)
  assert.equal(db.txCounts.committed, 0)
})

test('完单事务：清理步骤抛错 → 状态同样回滚（CAS 与清理同一事务）', async () => {
  reset({ failOn: 'messages' })
  const { status } = await postFinalize()

  assert.equal(status, 500)
  assert.equal(db.state.orders[0].status, 'pending_balance', '清理失败时状态必须回滚')
  assert.equal(db.state.order_logs.length, 0)
  assert.equal(db.state.order_messages.length, 2)
  assert.equal(db.txCounts.rolledBack, 1)
})

test('完单事务：CAS 冲突仍返回 409 STATE_CHANGED 且整体回滚', async () => {
  reset({ conflict: true })
  const { status, json } = await postFinalize()

  assert.equal(status, 409)
  assert.equal(json.code, 'STATE_CHANGED')
  assert.equal(db.state.orders[0].status, 'pending_balance')
  assert.equal(db.state.order_logs.length, 0)
  assert.equal(db.txCounts.rolledBack, 1)
  assert.equal(db.txCounts.committed, 0)
})
