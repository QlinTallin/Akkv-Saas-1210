/**
 * 版本与配额的纯函数测试。
 *
 * 只测不碰数据库的那部分：预设、覆盖合并、非法值兜底。
 * 真正"超了会不会 403"要靠集成测试，等有测试库再补（现在靠手工在 NAS 上验）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PLAN_PRESETS, UNLIMITED, describeLimit, isPlanId, limitsOf } from '../src/lib/plans'

test('不认识的版本一律按 free 算（防止 plan 字段被写脏就变成不限量）', () => {
  assert.deepEqual(limitsOf('platinum', null), PLAN_PRESETS.free)
  assert.deepEqual(limitsOf('', null), PLAN_PRESETS.free)
  assert.deepEqual(limitsOf('pro', null), PLAN_PRESETS.pro)
})

test('覆盖只认已知键与数字，其余忽略', () => {
  const merged = limitsOf('basic', { customers: 800, photos: '1200', staff: 'abc', bogus: 999999 })
  assert.equal(merged.customers, 800)
  assert.equal(merged.photos, 1200) // 字符串数字也接受（表单传上来的就是字符串）
  assert.equal(merged.staff, PLAN_PRESETS.basic.staff) // 非数字 → 用预设
  assert.equal(merged.storageGb, PLAN_PRESETS.basic.storageGb)
  assert.equal('bogus' in merged, false) // 不认识的键不许混进来
})

test('覆盖可以放开到不限，也可以收紧', () => {
  assert.equal(limitsOf('free', { photos: UNLIMITED }).photos, UNLIMITED)
  assert.equal(limitsOf('enterprise', { customers: 50 }).customers, 50)
})

test('额度文案：不限要说明白，不写 -1', () => {
  assert.equal(describeLimit('photos', 300), '300 张例图')
  assert.equal(describeLimit('customers', UNLIMITED), '不限位客户')
})

test('版本 id 校验', () => {
  assert.equal(isPlanId('pro'), true)
  assert.equal(isPlanId('Pro'), false)
  assert.equal(isPlanId(null), false)
})
