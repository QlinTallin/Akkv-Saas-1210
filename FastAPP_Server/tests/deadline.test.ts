import test from 'node:test'
import assert from 'node:assert/strict'
import {
  acceptedAtAfterPromiseChange,
  computeDeadlines,
  deadlineStateOf,
  isOverdue,
  resolveSlaDays,
} from '../src/lib/deadline'

/**
 * 交期承诺三条核心规则的纯函数断言：
 *   1. 下单算 deadline：套系值优先，没配回退工作室默认
 *   2. overdue：今天晚于交付截止日、且还没交付
 *   3. 商家改期后 accepted_at 的清空规则（日期没变保留，变了清空）
 * 不需要数据库。
 */

const studio = { slaSelectDays: 5, slaDeliverDays: 15 }

test('日期计算：套系值优先，null/undefined/0/负数回退工作室默认', () => {
  assert.deepEqual(resolveSlaDays({ slaSelectDays: 3, slaDeliverDays: 10 }, studio), {
    selectDays: 3,
    deliverDays: 10,
  })
  // 只配了一个：配了的用套系，另一个回退默认
  assert.deepEqual(resolveSlaDays({ slaSelectDays: 7, slaDeliverDays: null }, studio), {
    selectDays: 7,
    deliverDays: 15,
  })
  // 脏数据（0 / 负数）当没配
  assert.deepEqual(resolveSlaDays({ slaSelectDays: 0, slaDeliverDays: -2 }, studio), {
    selectDays: 5,
    deliverDays: 15,
  })
  // 完全没有套系（老数据/套系被删）
  assert.deepEqual(resolveSlaDays(null, studio), { selectDays: 5, deliverDays: 15 })
  assert.deepEqual(resolveSlaDays(undefined, studio), { selectDays: 5, deliverDays: 15 })
})

test('日期计算：截止日 = 拍摄日 + 天数，跨月/跨年/闰年都算对', () => {
  // 套系优先：拍摄日 2026-12-05 + 3 天选图 / 10 天交付
  assert.deepEqual(computeDeadlines('2026-12-05', { slaSelectDays: 3, slaDeliverDays: 10 }, studio), {
    selectDeadline: '2026-12-08',
    deliverDeadline: '2026-12-15',
  })
  // 默认回退：5 / 15 天，跨年
  assert.deepEqual(computeDeadlines('2026-12-25', null, studio), {
    selectDeadline: '2026-12-30',
    deliverDeadline: '2027-01-09',
  })
  // 闰年 2 月：2028-02-27 + 5 = 2028-03-03（2028 是闰年，2 月有 29 天）
  assert.deepEqual(computeDeadlines('2028-02-27', null, { slaSelectDays: 2, slaDeliverDays: 3 }), {
    selectDeadline: '2028-02-29',
    deliverDeadline: '2028-03-01',
  })
})

test('overdue 判定：今天严格晚于交付截止日才算超期，已交付/已取消不算', () => {
  const base = { status: 'selecting', deliverDeadline: '2026-12-20' }
  // 截止日当天不算超期（客户还有一整天）
  assert.equal(isOverdue(base, '2026-12-20'), false)
  assert.equal(isOverdue(base, '2026-12-21'), true)
  // 已交付、已取消不超期
  assert.equal(isOverdue({ ...base, status: 'delivered' }, '2026-12-31'), false)
  assert.equal(isOverdue({ ...base, status: 'cancelled' }, '2026-12-31'), false)
  // 没有交付截止日算不出来
  assert.equal(isOverdue({ status: 'selecting', deliverDeadline: null }, '2026-12-31'), false)
  assert.equal(isOverdue({ status: 'selecting' }, '2026-12-31'), false)
})

test('deadlineState 派生：超期 > 申请改期 > 已确认 > 待确认 > none', () => {
  const today = '2026-12-21'
  const promised = { status: 'selecting', promisedAt: '2026-12-01 10:00:00', deliverDeadline: '2026-12-20' }
  // 还没超期时：promised → accepted → change_requested 逐级升级
  assert.equal(deadlineStateOf({ ...promised, deliverDeadline: '2026-12-30' }, today), 'promised')
  assert.equal(
    deadlineStateOf({ ...promised, deliverDeadline: '2026-12-30', acceptedAt: '2026-12-02 10:00:00' }, today),
    'accepted',
  )
  assert.equal(
    deadlineStateOf(
      { ...promised, deliverDeadline: '2026-12-30', acceptedAt: '2026-12-02 10:00:00', promiseChangeAt: '2026-12-03 09:00:00' },
      today,
    ),
    'change_requested',
  )
  // 超期优先级最高：客户确认过/申请过改期都盖不住红色超期
  assert.equal(
    deadlineStateOf(
      { ...promised, acceptedAt: '2026-12-02 10:00:00', promiseChangeAt: '2026-12-20 09:00:00' },
      today,
    ),
    'overdue',
  )
  // 什么都没有 → none（老订单）；下单自动算出的日期不算商家"确认"
  assert.equal(deadlineStateOf({ status: 'pending_deposit', deliverDeadline: '2026-12-30' }, today), 'none')
  assert.equal(deadlineStateOf({ status: 'pending_deposit' }, today), 'none')
})

test('改期清空 accepted_at：日期变了就清空，没变保留；只确认一个日期也算改期', () => {
  const prev = { selectDeadline: '2026-12-10', deliverDeadline: '2026-12-20' }
  const accepted = '2026-12-02 10:00:00'

  // 两个日期都没变：保留客户确认（商家只是重新点了一下"确认交期"）
  assert.equal(acceptedAtAfterPromiseChange(prev, { ...prev }, accepted), accepted)
  // 交付日改了：清空，客户必须重新确认
  assert.equal(
    acceptedAtAfterPromiseChange(prev, { selectDeadline: '2026-12-10', deliverDeadline: '2026-12-22' }, accepted),
    null,
  )
  // 选图日改了：同样清空
  assert.equal(
    acceptedAtAfterPromiseChange(prev, { selectDeadline: '2026-12-11', deliverDeadline: '2026-12-20' }, accepted),
    null,
  )
  // 之前本来没确认过：改期后还是 null / 没变还是 null
  assert.equal(acceptedAtAfterPromiseChange(prev, prev, null), null)
  assert.equal(acceptedAtAfterPromiseChange(prev, prev, undefined), null)
})
