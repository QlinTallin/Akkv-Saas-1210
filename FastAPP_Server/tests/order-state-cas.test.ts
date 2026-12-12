/**
 * 审计第 3 条（P1）：订单状态并发覆盖。
 *
 * 修复前：所有状态动作都是无条件 `UPDATE orders SET status=? WHERE id=?`，
 * 两个后台页面（或客户取消与商家完单）同时操作时，后写的会静默盖掉前一个状态。
 *
 * 修复后：状态变更类 SQL 一律带原状态条件 `AND status = ?`，affectedRows === 0
 * 说明订单刚被别处改过 → 409 STATE_CHANGED；非状态字段更新不受影响。
 * 本测试覆盖乐观锁断言 + 源码形态（本机没有 MySQL，无法真并发）。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { assertStateChanged } from '../src/lib/orderGuards'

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

const admin = read('src/routes/admin.ts')
const orders = read('src/routes/orders.ts')

test('两个并发状态更新只有一个成功：先读旧状态、再带旧状态写两次，第二次 affectedRows=0 → 409 STATE_CHANGED', () => {
  // 模拟：第一次更新命中 1 行（成功），第二次用同一个旧状态条件只命中 0 行
  assert.doesNotThrow(() => assertStateChanged(1))
  let err: { status?: number; code?: string; message?: string } | undefined
  try {
    assertStateChanged(0)
  } catch (e) {
    err = e as { status?: number; code?: string; message?: string }
  }
  assert.ok(err, 'affectedRows=0 必须抛错，不能静默成功')
  assert.equal(err.code, 'STATE_CHANGED')
  assert.equal(err.status, 409)
  assert.match(err.message ?? '', /订单刚被别处改过/)
  assert.match(err.message ?? '', /刷新/)
})

test('admin 所有状态变更 SQL 都带原状态条件 AND status = ?（非状态字段更新不动）', () => {
  const statusLines = admin
    .split('\n')
    .filter((line) => /UPDATE orders SET\s+status/.test(line))
  // mark_shot / copy_done / open_select / close_select / upload_retouch /
  // 定金确认 / 尾款确认 / send_delivery / cancel / finalize 等动作
  assert.ok(statusLines.length >= 9, `状态变更 SQL 至少 9 处，实际 ${statusLines.length}`)
  for (const line of statusLines) {
    assert.match(line, /AND status = \?/, `状态更新缺乐观锁条件：${line.trim()}`)
  }

  // 非状态字段更新保持原样（不能给它们也塞状态条件，否则未读状态时会误报冲突）
  assert.match(admin, /UPDATE orders SET started_at = NOW\(3\) WHERE id = \?/)
  assert.match(admin, /UPDATE orders SET shoot_ended_at = NOW\(3\) WHERE id = \?/)
  assert.match(admin, /UPDATE orders SET download_url = \? WHERE id = \?/)
  assert.match(admin, /UPDATE orders SET download_url = NULL WHERE id = \?/)
  assert.match(admin, /UPDATE orders SET select_deadline = \?, deliver_deadline = \?, promised_at = NOW\(3\)/)
})

test('每个状态动作命中 0 行时都调用 assertStateChanged（admin）', () => {
  const calls = admin.match(/assertStateChanged\(/g) ?? []
  assert.ok(calls.length >= 10, `assertStateChanged 调用至少 10 处，实际 ${calls.length}`)
  // 关键动作逐个点名，防止以后新增动作漏掉
  for (const marker of [
    'assertStateChanged(shotUpd.affectedRows)',
    'assertStateChanged(copiedUpd.affectedRows)',
    'assertStateChanged(openUpd.affectedRows)',
    'assertStateChanged(closeUpd.affectedRows)',
    'assertStateChanged(retouchUpd.affectedRows)',
    'assertStateChanged(depUpd.affectedRows)',
    'assertStateChanged(balUpd.affectedRows)',
    'assertStateChanged(deliverUpd.affectedRows)',
    'assertStateChanged(cancelUpd.affectedRows)',
    'assertStateChanged(finalized.affectedRows)',
  ]) {
    assert.ok(admin.includes(marker), `缺少 ${marker}`)
  }
})

test('客户侧状态变更（取消 / 试修确认 / 提交选片）同样带原状态条件', () => {
  const statusLines = orders
    .split('\n')
    .filter((line) => /UPDATE orders SET\s+status/.test(line))
  assert.ok(statusLines.length >= 3, `客户侧状态更新至少 3 处，实际 ${statusLines.length}`)
  for (const line of statusLines) {
    assert.match(line, /AND status = \?/, `客户侧状态更新缺乐观锁条件：${line.trim()}`)
  }
  assert.match(orders, /assertStateChanged\(upd\.affectedRows\)/)
  // 提交选片用 affectedRows 判断「商家刚好关闭选图」时不抢状态
  assert.match(orders, /advanced = Number\(\(upd as \{ affectedRows\?: number \}\)\.affectedRows \?\? 0\) > 0/)
})
