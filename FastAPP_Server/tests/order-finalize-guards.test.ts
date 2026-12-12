/**
 * 审计第 1 条（P1）：完单（finalize）缺少业务校验。
 *
 * 修复前：admin.ts 的 POST /orders/:id/finalize 只校验「商家选了哪种交付方式」，
 * 于是已取消/待定金的单可以被直接完单，没收钱的单也能拿到终稿。
 *
 * 修复后：完单前按「状态 → 收款 → 交付物」三道闸门顺序校验，错误码分别是
 * ORDER_NOT_FINALIZABLE / UNPAID / NO_DELIVERY_FILE，message 都是 300+ 字的中文说明。
 * 本测试覆盖纯函数 + 路由实现形态（本机没有 MySQL，起不了真实请求）。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import {
  FINALIZABLE_STATUSES,
  assertOrderFinalizable,
  assertOrderSettled,
  noDeliveryFileError,
} from '../src/lib/orderGuards'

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

interface CaughtError {
  status?: number
  code?: string
  message?: string
}

function catchError(fn: () => unknown): CaughtError {
  try {
    fn()
  } catch (e) {
    return e as CaughtError
  }
  throw new Error('预期抛错，但函数正常返回了')
}

test('未付款不能完单：已收 < 应收 → 409 UNPAID，message 300+ 字', () => {
  for (const [paid, total] of [
    [0, 23800],
    [7000, 23800],
    [23799, 23800],
  ] as const) {
    const err = catchError(() => assertOrderSettled(paid, total))
    assert.equal(err.code, 'UNPAID')
    assert.equal(err.status, 409)
    assert.ok((err.message ?? '').length >= 300, 'message 必须是 300+ 字中文说明')
    assert.match(err.message ?? '', /尚未结清/)
    assert.match(err.message ?? '', /已收/)
    assert.match(err.message ?? '', /应收/)
  }
  // 刚好结清 / 多付（线下多收）都允许完单
  assert.doesNotThrow(() => assertOrderSettled(23800, 23800))
  assert.doesNotThrow(() => assertOrderSettled(30000, 23800))
  // paid_amount 为 NULL/脏数据按 0 处理，不能绕过校验
  assert.equal(catchError(() => assertOrderSettled(null as unknown as number, 100)).code, 'UNPAID')
})

test('已取消不能完单 → ORDER_NOT_FINALIZABLE，message 300+ 字', () => {
  const err = catchError(() => assertOrderFinalizable('cancelled'))
  assert.equal(err.code, 'ORDER_NOT_FINALIZABLE')
  assert.equal(err.status, 409)
  assert.ok((err.message ?? '').length >= 300, 'message 必须是 300+ 字中文说明')
  assert.match(err.message ?? '', /已取消/)
  assert.match(err.message ?? '', /不能完单/)
})

test('状态不是 pending_balance 不能完单：其余状态一律拒，仅 pending_balance / retouch_review 放行', () => {
  // 按设计只有这两个状态能交付
  assert.deepEqual([...FINALIZABLE_STATUSES], ['pending_balance', 'retouch_review'])
  for (const status of ['pending_balance', 'retouch_review']) {
    assert.doesNotThrow(() => assertOrderFinalizable(status), `${status} 应允许完单`)
  }
  for (const status of [
    'cancelled',
    'pending_deposit',
    'waiting_shoot',
    'copying',
    'copied',
    'selecting',
    'delivered',
    'shooting',
  ]) {
    const err = catchError(() => assertOrderFinalizable(status))
    assert.equal(err.code, 'ORDER_NOT_FINALIZABLE', `${status} 必须拒绝`)
    assert.ok((err.message ?? '').includes(status), 'message 应指出当前状态')
  }
})

test('终稿文件缺失 → 400 NO_DELIVERY_FILE，message 300+ 字', () => {
  const err = catchError(() => {
    throw noDeliveryFileError()
  })
  assert.equal(err.code, 'NO_DELIVERY_FILE')
  assert.equal(err.status, 400)
  assert.ok((err.message ?? '').length >= 300, 'message 必须是 300+ 字中文说明')
  assert.match(err.message ?? '', /终稿/)
  assert.match(err.message ?? '', /取件包/)
})

test('finalize 路由接入三道闸门，且状态推进带原状态条件（源码级）', () => {
  const finalizeAt = admin.indexOf("'/orders/:id/finalize'")
  assert.ok(finalizeAt > 0, '找不到 finalize 路由')
  const segment = admin.slice(finalizeAt, finalizeAt + 6000)

  // 1. 状态；2. 收款；3. 交付物（终稿文件/链接）
  assert.match(segment, /assertOrderFinalizable\(order\.status\)/)
  assert.match(segment, /assertOrderSettled\(order\.paid_amount, order\.total_amount\)/)
  assert.match(segment, /throw noDeliveryFileError\(\)/)
  // 只在交付方式为「已上传终稿」时需要文件，外部链接不算
  assert.match(segment, /choice\.kind === 'external'/)
  assert.match(segment, /FROM order_files/)
  // 顺序必须是先状态、再收款、再交付方式
  const i1 = segment.indexOf('assertOrderFinalizable(')
  const i2 = segment.indexOf('assertOrderSettled(')
  const i3 = segment.indexOf('deliveryChoiceOf(')
  assert.ok(i1 < i2 && i2 < i3, '校验顺序必须是状态 → 收款 → 交付物')

  // 完单写入也是状态变更：必须带 AND status = ? 防止覆盖别处刚改的状态
  assert.match(
    segment,
    /UPDATE orders SET status = 'delivered'[\s\S]{0,200}WHERE id = \? AND tenant_id = \? AND status = \?/,
  )
  assert.match(segment, /assertStateChanged\(finalized\.affectedRows\)/)
})
