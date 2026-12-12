import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

/**
 * 审计第 3 条（路由层部分）：改签不再依赖 schedule_slots 存在目标行。
 *
 * 规则本身在 booking-rules.test.ts 里逐条验证；这里断言路由实现真的不再
 * 用「SELECT 目标行 → 没行就失败」这种写法，而是走统一规则校验。
 */

function read(file: string): string {
  // npm test 的 cwd 是 FastAPP_Server；从 cwd 向上找包含 src 的目录，避免宿主机路径差异
  let dir = process.cwd()
  for (let i = 0; i < 5; i += 1) {
    try {
      const text = readFileSync(path.join(dir, file), 'utf8')
      return text
    } catch {
      dir = path.dirname(dir)
    }
  }
  throw new Error(`找不到 ${file}（cwd=${process.cwd()}）`)
}

test('改签：不再 SELECT schedule_slots 目标行，也不再抛 SLOT_NOT_FOUND', () => {
  const admin = read('src/routes/admin.ts')
  // 旧实现的核心：SELECT ... FROM schedule_slots ... FOR UPDATE + SLOT_NOT_FOUND
  assert.equal(admin.includes('SLOT_NOT_FOUND'), false, '不应再出现「目标时段不存在」的依赖行错误')
  assert.equal(
    /SELECT[^`']*FROM schedule_slots[\s\S]{0,120}FOR UPDATE/.test(admin),
    false,
    '不应再 SELECT schedule_slots 行加锁来判断目标时段是否存在',
  )
  // 新实现：统一规则校验 + 只要旧行存在就减计数、目标行 upsert（没行也能建）
  assert.match(admin, /assertBookable\(\{/)
  assert.match(admin, /INSERT INTO schedule_slots[\s\S]{0,200}ON DUPLICATE KEY UPDATE booked = booked \+ 1/)
  assert.match(admin, /UPDATE schedule_slots SET booked = GREATEST\(booked - 1, 0\)/)
})

test('改签：服务端校验营业时间、手排时段/容量、时长与缓冲、冲突', () => {
  const admin = read('src/routes/admin.ts')
  assert.match(admin, /await loadBusinessHours\(\)/)
  assert.match(admin, /durationMin/)
  assert.match(admin, /bufferMin/)
  assert.match(admin, /FROM schedule_windows/)
  assert.match(admin, /countInWindow\(booked, win\)/)
  // 目标日其它单加锁后再判冲突（FOR UPDATE 保证并发改签不重叠）
  assert.match(admin, /FROM orders[\s\S]{0,220}FOR UPDATE/)
})

test('下单：bookSlot 也用同一套规则（动态生成时段，不依赖预插行）', () => {
  const schedule = read('src/services/schedule.ts')
  assert.match(schedule, /assertBookable\(\{/)
  assert.match(schedule, /loadBusinessHours\(\)/)
  assert.match(schedule, /FROM schedule_windows/)
  // 仍保留 schedule_slots 的计数 upsert，但不再拿它当"时段是否存在"的判据
  assert.match(schedule, /ON DUPLICATE KEY UPDATE booked = booked \+ 1/)
})
