/**
 * 审计第 4 条（P1）：取消订单事务不完整。
 *
 * 修复前：客户取消时先改订单状态，再单独退券、单独释放排期；任何一步失败，
 * 前面已经生效 —— 出现「订单取消了但券没退」「券退了档期还占着」。
 *
 * 修复后：改状态 + 退券 + 释放排期放进同一个 withTx（同一连接），任一失败整体回滚；
 * 退券同时恢复 user_coupons 为 unused 并把 coupons.claimed 减 1（GREATEST 兜底不为负）。
 * 本测试覆盖事务边界与 SQL 形态（本机没有 MySQL，无法真回滚）。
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

const orders = read('src/routes/orders.ts')
const admin = read('src/routes/admin.ts')
const couponLib = read('src/lib/couponOrder.ts')
const schedule = read('src/services/schedule.ts')

test('取消订单：改状态 + 退券 + 释放排期在同一事务内，且顺序固定', () => {
  const cancelAt = orders.indexOf('PAID_CANNOT_CANCEL')
  assert.ok(cancelAt > 0, '找不到客户取消逻辑')

  const txAt = orders.lastIndexOf('await tx(async (conn) => {', cancelAt)
  const paidCheckAt = orders.indexOf(
    "SELECT id FROM payments WHERE order_id = ? AND status = 'paid' LIMIT 1 FOR UPDATE",
    txAt,
  )
  const updateAt = orders.indexOf("'UPDATE orders SET status = ? WHERE id = ? AND tenant_id = ? AND status = ?'", txAt)
  const refundAt = orders.indexOf('refundOrderCoupons(conn, id)', txAt)
  const releaseAt = orders.indexOf('releaseSlot(order.scheduled_date, order.photographer, order.slot_start, conn)', txAt)

  assert.ok(txAt >= 0, '取消必须包在事务里')
  assert.ok(paidCheckAt > txAt, '已支付检查必须在事务内')
  assert.ok(updateAt > paidCheckAt, '先查支付再改状态')
  assert.ok(refundAt > updateAt, '退券必须在状态更新之后、同一事务内')
  assert.ok(releaseAt > refundAt, '释放排期必须在退券之后、同一事务内')

  // 释放排期只能有这一处调用，不能事务外再调一次（否则重复释放会把 booked 减两次）
  const releaseCalls = orders.match(/releaseSlot\(order\.scheduled_date/g) ?? []
  assert.equal(releaseCalls.length, 1, 'releaseSlot 只能调用一次（且带 conn 在事务内）')
  assert.equal(
    orders.includes('releaseSlot(order.scheduled_date, order.photographer, order.slot_start)'),
    false,
    '旧的「事务外释放排期」调用必须移除',
  )
})

test('取消后券可再用：user_coupons 恢复 unused，coupons.claimed 减 1 且不低于 0', () => {
  // 退券只处理本单已用的券，并锁行防止并发重复退
  assert.match(
    couponLib,
    /SELECT id, coupon_id FROM user_coupons WHERE order_id = \? AND status = 'used' FOR UPDATE/,
  )
  assert.match(
    couponLib,
    /UPDATE user_coupons SET status = 'unused', used_at = NULL, order_id = NULL WHERE id = \? AND status = 'used'/,
  )
  // claimed -= 1 必须夹到 0 以上，否则脏数据会把库存减成负数
  assert.match(couponLib, /UPDATE coupons SET claimed = GREATEST\(claimed - 1, 0\) WHERE id = \?/)
  // 商家后台取消走同一套退券逻辑
  assert.match(admin, /await refundOrderCoupons\(conn, id\)/)
})

test('排期释放支持事务连接：booked 减 1 且夹到 0，满档日恢复 open', () => {
  assert.match(schedule, /export async function releaseSlot\(\s*date: string,\s*photographer: string,\s*slotStart: string,\s*conn\?:/)
  assert.match(schedule, /if \(conn\) await conn\.query\(sql, params\)/)
  assert.match(schedule, /UPDATE schedule_slots SET booked = GREATEST\(booked - 1, 0\)/)
  assert.match(
    schedule,
    /UPDATE schedule_days SET status = \? WHERE date = \? AND photographer = \? AND status = \?/,
  )
})

test('事务由 db.tx 统一提交/回滚：取消分支内不再有事务外的状态写入', () => {
  const cancelAt = orders.indexOf('PAID_CANNOT_CANCEL')
  const txAt = orders.lastIndexOf('await tx(async (conn) => {', cancelAt)
  const txEnd = orders.indexOf('await exec(\'INSERT INTO order_logs', txAt)
  assert.ok(txEnd > txAt)
  const cancelBody = orders.slice(txAt, txEnd)
  // 事务体内所有写操作都必须用 conn（txExec / conn.query），不能偷用全局 exec
  assert.equal(/(?<!tx)exec\(/.test(cancelBody.replace(/txExec\(/g, '')), false, '取消事务内不能用全局 exec')
  // 订单日志在事务提交后写（失败不应回滚状态）
  assert.match(orders.slice(txEnd, txEnd + 400), /action, actor_id\) VALUES \(\?,\?,\?,\?\)[\s\S]{0,80}'cancel'/)
})
