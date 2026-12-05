import test from 'node:test'
import assert from 'node:assert/strict'
import { conflicts, generateSlots } from '../src/lib/slots'

test('正片 120 分钟 + 30 缓冲，10:00-19:00 一天只有三个可选开始时间', () => {
  const slots = generateSlots({ opensAt: '10:00', closesAt: '19:00', durationMin: 120, bufferMin: 30 })
  assert.deepEqual(
    slots.map((s) => `${s.start}-${s.end}`),
    ['10:00-12:00', '12:30-14:30', '15:00-17:00'],
  )
  // 17:30 开场会拍到 19:30，超出营业时间，不该出现
  assert.equal(slots.every((s) => s.available), true)
})

test('场照 30 分钟 + 15 缓冲，同样的窗口能卖出十单', () => {
  const slots = generateSlots({ opensAt: '10:00', closesAt: '19:00', durationMin: 30, bufferMin: 15 })
  assert.equal(slots.length, 12) // 10:00 起每 45 分钟一单，最后一单 18:15-18:45
  assert.equal(slots[0].start, '10:00')
  assert.equal(slots[slots.length - 1].end, '18:45')
})

test('已被占用的时段整段不可选，但缓冲过去之后的时间还能卖', () => {
  const slots = generateSlots({
    opensAt: '10:00',
    closesAt: '19:00',
    durationMin: 120,
    bufferMin: 30,
    booked: [{ start: '12:30', end: '14:30' }],
  })
  const byStart = new Map(slots.map((s) => [s.start, s]))
  assert.equal(byStart.get('12:30')?.available, false)
  assert.equal(byStart.get('12:30')?.reason, 'booked')
  assert.equal(byStart.get('10:00')?.available, true)
  assert.equal(byStart.get('15:00')?.available, true)
})

test('部分重叠也算占用（15:10 的单会挡住 15:00 这一档）', () => {
  const slots = generateSlots({
    opensAt: '10:00',
    closesAt: '19:00',
    durationMin: 120,
    bufferMin: 30,
    booked: [{ start: '15:10', end: '17:00' }],
  })
  assert.equal(slots.find((s) => s.start === '15:00')?.available, false)
})

test('时长比营业窗口还长时，返回空数组而不是抛错', () => {
  assert.deepEqual(generateSlots({ opensAt: '10:00', closesAt: '11:00', durationMin: 120 }), [])
  assert.deepEqual(generateSlots({ opensAt: '10:00', closesAt: '19:00', durationMin: 0 }), [])
  assert.deepEqual(generateSlots({ opensAt: '19:00', closesAt: '10:00', durationMin: 60 }), [])
})

test('conflicts 把两边的缓冲都算进去', () => {
  // 无缓冲时相邻不冲突
  assert.equal(conflicts({ start: '10:00', end: '12:00' }, { start: '12:00', end: '14:00' }), false)
  // 后一单有 30 分钟缓冲，就压到前一单了
  assert.equal(conflicts({ start: '10:00', end: '12:00' }, { start: '12:00', end: '14:00' }, 30), true)
  // 前一单的缓冲同样会挡住后一单
  assert.equal(conflicts({ start: '12:00', end: '14:00' }, { start: '10:00', end: '12:00' }, 0, 30), true)
})
