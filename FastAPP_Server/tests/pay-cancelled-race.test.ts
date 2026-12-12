/**
 * 审计第 5 条（P1）：支付与取消竞态。
 *
 * 修复前：客户取消订单后，微信的迟到回调仍会把 payments 标 paid 并给 paid_amount 入账；
 * 订单已 cancelled/delivered 也会被重复加钱，退款与对账没有依据。
 *
 * 修复后：
 *   · 回调在事务内 SELECT ... FOR UPDATE 订单后，若 status 是 cancelled（或 delivered）
 *     → 不入账，payments.status='refund_pending' 并返回 SUCCESS（微信要求 200 幂等），日志留痕；
 *   · 客户取消订单时同事务检查已成功支付 → 409 PAID_CANNOT_CANCEL（提示走退款）。
 * 本测试覆盖源码形态 + 迁移脚本（本机没有 MySQL 与微信回调，无法真跑）。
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

const pay = read('src/routes/pay.ts')
const orders = read('src/routes/orders.ts')
const migration = read('sql/027_refund_pending_and_deposit_rule.sql')

test('支付回调遇到 cancelled 订单不入账，payments.status 标 refund_pending 并返回成功（幂等）', () => {
  const branchAt = pay.indexOf("order.status === 'cancelled' || order.status === 'delivered'")
  assert.ok(branchAt > 0, '回调缺少 cancelled/delivered 分支')

  const paidUpsertAt = pay.indexOf("ON DUPLICATE KEY UPDATE status = 'paid'")
  assert.ok(branchAt < paidUpsertAt, '竞态判断必须在「入账」写入之前')

  // 幂等：已处理过的支付单先返回（微信重试不再走任何写入）
  assert.ok(pay.indexOf('already paid') < branchAt, '已支付幂等返回必须在竞态分支之前')

  // 订单行必须在事务内 FOR UPDATE 后再判状态
  const lockAt = pay.indexOf('FROM orders WHERE order_no = ? LIMIT 1 FOR UPDATE')
  assert.ok(lockAt > 0 && lockAt < branchAt, '必须先锁订单行再判断状态')

  const branch = pay.slice(branchAt, paidUpsertAt)
  assert.match(branch, /INSERT INTO payments/)
  assert.match(branch, /'refund_pending'/)
  assert.match(branch, /status = IF\(status = 'paid', status, 'refund_pending'\)/, '重复回调不能覆盖 paid/重复标')
  assert.match(branch, /return \{ code: 'SUCCESS', message: `order \$\{order\.status\}, payment marked refund_pending` \}/)
  // 取消/交付后的回调绝不能再加 paid_amount
  assert.equal(branch.includes('paid_amount'), false, 'cancelled/delivered 分支不得改订单金额')
  // 日志留痕：console.warn + order_logs
  assert.match(branch, /console\.warn\(/)
  assert.match(branch, /\[pay\] 订单 \$\{order\.id\} 状态=\$\{order\.status\}，回调不入账/)
  assert.match(branch, /pay_refund_pending_\$\{stage\}/)
})

test('已交付订单的迟到回调同样拒绝重复入账（不二次加钱）', () => {
  // 与 cancelled 共用同一分支，只要 delivered 出现在条件里即可
  assert.match(pay, /order\.status === 'cancelled' \|\| order\.status === 'delivered'/)
  const branchAt = pay.indexOf("order.status === 'cancelled' || order.status === 'delivered'")
  const nextPaidUpsert = pay.indexOf("ON DUPLICATE KEY UPDATE status = 'paid'", branchAt)
  const branch = pay.slice(branchAt, nextPaidUpsert)
  assert.equal(/paid_amount\s*=\s*paid_amount\s*\+/.test(branch), false)
})

test('取消订单时同事务检查已成功支付 → 409 PAID_CANNOT_CANCEL（提示走退款）', () => {
  const at = orders.indexOf('PAID_CANNOT_CANCEL')
  assert.ok(at > 0, '取消逻辑缺少 PAID_CANNOT_CANCEL')
  const before = orders.slice(Math.max(0, at - 1200), at + 600)
  assert.match(before, /SELECT id FROM payments WHERE order_id = \? AND status = 'paid' LIMIT 1 FOR UPDATE/)
  assert.match(before, /new ApiError\(\s*409,/)
  assert.match(before, /退款/)
  // 已支付时抛错必须发生在状态更新之前：抛错 → 事务回滚 → 订单不会被取消
  const paidCheckAt = orders.indexOf("SELECT id FROM payments WHERE order_id = ? AND status = 'paid' LIMIT 1 FOR UPDATE", at - 1600)
  const cancelUpdateAt = orders.indexOf("'UPDATE orders SET status = ? WHERE id = ? AND tenant_id = ? AND status = ?'", paidCheckAt)
  assert.ok(paidCheckAt > 0 && cancelUpdateAt > paidCheckAt, '先查已支付，再改状态')
})

test('payments 状态枚举已包含 refund_pending（迁移脚本 027）', () => {
  assert.match(
    migration,
    /ALTER TABLE payments\s+MODIFY status ENUM\('created','paid','failed','refund_pending'\) NOT NULL DEFAULT 'created'/,
  )
  // 老库按 payments.stage 唯一键 upsert；枚举不扩会直接报 data truncated
  assert.match(pay, /SELECT status FROM payments WHERE order_id = \? AND stage = \? LIMIT 1 FOR UPDATE/)
})
