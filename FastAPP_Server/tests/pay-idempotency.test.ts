import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { parseOutTradeNo } from '../src/routes/pay'

/**
 * 审计第 5 条：支付回调幂等。
 *
 * 修复前（已核实）：payments 是否已 paid 的查询在 tx 外；tx 内只做
 * `UPDATE orders SET status=..., paid_amount = paid_amount + ?`。
 * 微信同一笔回调并发/重试时，两个请求都能看到旧状态，金额会被加两次。
 *
 * 修复后：订单行、payments 行都在同一个事务里 SELECT ... FOR UPDATE 后再判，
 * 已处理直接返回 200 成功；定金只在首次入账时加一次。
 * 本测试覆盖纯函数 + 实现形态（本机没有 MySQL，起不了真并发）。
 */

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

test('回调单号解析：尾款 B / 定金 D 与老单兼容', () => {
  assert.deepEqual(parseOutTradeNo('20261212001D'), { orderNo: '20261212001', stage: 'deposit' })
  assert.deepEqual(parseOutTradeNo('20261212001B'), { orderNo: '20261212001', stage: 'balance' })
  // 老单不带后缀时按定金处理（与旧实现一致）
  assert.deepEqual(parseOutTradeNo('202612120019'), { orderNo: '20261212001', stage: 'deposit' })
})

test('回调：查订单、查支付单都在事务内并 FOR UPDATE（串行化并发回调）', () => {
  assert.match(pay, /const reply = await tx\(async \(conn\) => \{/)
  assert.match(pay, /FROM orders WHERE order_no = \? LIMIT 1 FOR UPDATE/)
  assert.match(pay, /SELECT status FROM payments WHERE order_id = \? AND stage = \? LIMIT 1 FOR UPDATE/)
  // 旧的 tx 外查询必须消失
  assert.equal(pay.includes("one<{ status: string }>('SELECT status FROM payments"), false)
})

test('回调：已处理直接返回成功（微信重试不会重复入账）', () => {
  assert.match(pay, /payRows\[0\]\?\.status === 'paid'[\s\S]{0,120}already paid/)
  assert.match(pay, /ON DUPLICATE KEY UPDATE status = 'paid'/)
})

test('回调：paid_amount 只在定金首次入账时加一次，尾款是覆盖写', () => {
  const plus = pay.match(/paid_amount = paid_amount \+/g) ?? []
  assert.equal(plus.length, 1, 'paid_amount 只能有一处 + 号累加，且必须在幂等判断之后')
  assert.match(pay, /paid_amount = total_amount/)
  // 累加语句必须出现在「已处理直接返回」之后
  assert.ok(pay.indexOf('already paid') < pay.indexOf('paid_amount = paid_amount +'))
})
