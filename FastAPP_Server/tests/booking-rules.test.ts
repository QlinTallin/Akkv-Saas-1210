import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../src/http'
import { assertBookable } from '../src/lib/booking'

/**
 * 审计第 3 条：改签/下单依赖 DB 时段行。
 *
 * 排期现在是动态生成（lib/slots.ts generateSlots + schedule_windows 手排覆盖），
 * schedule_slots 里不一定有行。所以"能不能约"必须由规则判断（本文件），
 * 不能靠 SELECT 目标行存不存在。这里覆盖规则本身；路由层"不再查行"由
 * reschedule-dynamic.test.ts 做源码断言。
 */

const hours = { opensAt: '10:00', closesAt: '19:00' }

function errCode(fn: () => void): { status: number; code: string } {
  try {
    fn()
  } catch (err) {
    assert.ok(err instanceof ApiError)
    return { status: err.status, code: err.code }
  }
  throw new Error('应当抛错，但通过了')
}

test('动态时段：目标合法但 DB 没有 schedule_slots 行也能改签/下单', () => {
  // 没有手排 windows、没有已占用单 —— 这正是"DB 无行"的场景，规则上应通过
  assert.doesNotThrow(() =>
    assertBookable({
      request: { start: '14:00', end: '16:00', durationMin: 120, bufferMin: 30 },
      hours,
      windows: [],
      booked: [],
    }),
  )
})

test('改签校验：落在营业时间内', () => {
  assert.equal(
    errCode(() =>
      assertBookable({ request: { start: '09:00', end: '11:00', durationMin: 120 }, hours }),
    ).code,
    'OUT_OF_BUSINESS_HOURS',
  )
  assert.equal(
    errCode(() =>
      assertBookable({ request: { start: '18:00', end: '20:00', durationMin: 120 }, hours }),
    ).code,
    'OUT_OF_BUSINESS_HOURS',
  )
})

test('改签校验：时长与开始/结束', () => {
  assert.equal(
    errCode(() => assertBookable({ request: { start: '16:00', end: '16:00', durationMin: 120 }, hours })).code,
    'BAD_SLOT_RANGE',
  )
  // 2 小时的正片不能塞进 1 小时空档
  assert.equal(
    errCode(() => assertBookable({ request: { start: '14:00', end: '15:00', durationMin: 120 }, hours })).code,
    'SLOT_TOO_SHORT',
  )
})

test('改签校验：自定义时段必须完整落在手排窗口内，且不超容量', () => {
  // 14:00-16:00 落在 13:00-18:00 窗口内 → 通过
  assert.doesNotThrow(() =>
    assertBookable({
      request: { start: '14:00', end: '16:00', durationMin: 120 },
      hours,
      windows: [{ start: '13:00', end: '18:00', capacity: 2, used: 0 }],
    }),
  )
  // 16:00-18:30 超出窗口
  assert.equal(
    errCode(() =>
      assertBookable({
        request: { start: '16:00', end: '18:30', durationMin: 120 },
        hours,
        windows: [{ start: '13:00', end: '18:00', capacity: 2, used: 0 }],
      }),
    ).code,
    'SLOT_OUT_OF_WINDOW',
  )
  // 容量已满
  assert.equal(
    errCode(() =>
      assertBookable({
        request: { start: '14:00', end: '16:00', durationMin: 120 },
        hours,
        windows: [{ start: '13:00', end: '18:00', capacity: 1, used: 1 }],
      }),
    ).code,
    'SLOT_FULL',
  )
  // capacity=0：商家手排的"这天已满不接单"
  assert.equal(
    errCode(() =>
      assertBookable({
        request: { start: '14:00', end: '16:00', durationMin: 120 },
        hours,
        windows: [{ start: '13:00', end: '18:00', capacity: 0, used: 0 }],
      }),
    ).code,
    'DAY_FULL',
  )
})

test('改签校验：已被占用（含缓冲）不能改过去', () => {
  // 14:00 那单 16:00 结束 + 30 分钟缓冲 → 到 16:30；改到 16:00 会撞上
  assert.equal(
    errCode(() =>
      assertBookable({
        request: { start: '16:00', end: '18:00', durationMin: 120, bufferMin: 30 },
        hours,
        booked: [{ start: '14:00', end: '16:30' }],
      }),
    ).code,
    'SLOT_CONFLICT',
  )
  // 16:30 开始就安全
  assert.doesNotThrow(() =>
    assertBookable({
      request: { start: '16:30', end: '18:30', durationMin: 120, bufferMin: 0 },
      hours,
      booked: [{ start: '14:00', end: '16:30' }],
    }),
  )
})
