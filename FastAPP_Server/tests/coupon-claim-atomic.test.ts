import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

/**
 * 审计第 4 条：优惠券并发超发。
 *
 * 修复前的真实缺陷（已按 git diff 核实）：库存检查与 user_coupons 查重都在
 * tx 外，tx 里只有无条件的 `UPDATE coupons SET claimed = claimed + 1`。
 * 两个请求并发时都能通过检查，claimed 会超过 stock。
 *
 * 修复后（本测试断言实现形态，因为本机没有 MySQL 无法起真并发）：
 *   1. 券行在事务内 SELECT ... FOR UPDATE，把同券领取串行化；
 *   2. 扣减用带条件的原子 UPDATE，affectedRows=0 视为已领完（兜底防超发）；
 *   3. 唯一键冲突 ER_DUP_ENTRY 翻译成 ALREADY_CLAIMED（事务回滚已扣计数）。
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

const coupons = read('src/routes/coupons.ts')

test('领券：库存检查在事务内，并锁券行（SELECT ... FOR UPDATE）', () => {
  // 旧的 tx 外检查写法必须消失
  assert.equal(
    coupons.includes("one<CouponRow>('SELECT * FROM coupons WHERE id = ? AND active = 1 LIMIT 1'"),
    false,
    '不能在事务外先查券再进事务',
  )
  assert.match(coupons, /SELECT \* FROM coupons WHERE id = \? AND active = 1 AND tenant_id = \? FOR UPDATE/)
})

test('领券：扣库存是带条件的原子 UPDATE，affectedRows=0 判已领完', () => {
  assert.match(
    coupons,
    /UPDATE coupons SET claimed = claimed \+ 1 WHERE id = \? AND \(stock = 0 OR claimed < stock\)/,
  )
  assert.match(coupons, /if \(upd\.affectedRows === 0\) throw ApiError\.conflict\('这张券已经领完了', 'COUPON_SOLD_OUT'\)/)
  // 声明为"已领完"的路径存在，且出现在原子扣减之后
  const atomicAt = coupons.indexOf('claimed < stock')
  const soldOutAt = coupons.indexOf("'COUPON_SOLD_OUT'", atomicAt)
  assert.ok(atomicAt >= 0 && soldOutAt > atomicAt)
})

test('领券：同用户并发重复领取由唯一键兜底（ER_DUP_ENTRY → ALREADY_CLAIMED）', () => {
  assert.match(coupons, /ER_DUP_ENTRY[\s\S]{0,160}ALREADY_CLAIMED/)
})

test('券码核销：核销也走带条件的原子扣减', () => {
  assert.match(
    coupons,
    /UPDATE coupons SET claimed = claimed \+ 1 WHERE id = \? AND \(stock = 0 OR claimed < stock\)[\s\S]{0,200}COUPON_SOLD_OUT/,
  )
  assert.match(coupons, /FROM coupon_codes WHERE code = \? AND tenant_id = \? FOR UPDATE/)
})
