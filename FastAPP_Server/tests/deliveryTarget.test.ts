import assert from 'node:assert/strict'
import test from 'node:test'
import { deliveryChoiceOf, FINALIZE_BODY } from '../src/lib/deliveryTarget'

/**
 * 2026-12-06 真机问题「完单时自己生成了取件链接」：
 * 完单必须显式二选一——用已上传终稿打包，或填外部网盘链接。
 * 这里锁住校验逻辑，避免以后又允许"不选就完单"。
 */

const ID = 'f'.repeat(26)

test('finalize：不选交付方式 → NO_DELIVERY_TARGET', () => {
  assert.throws(
    () => deliveryChoiceOf({}),
    (e: { code?: string }) => e.code === 'NO_DELIVERY_TARGET',
  )
  assert.throws(() => deliveryChoiceOf(undefined), (e: { code?: string }) => e.code === 'NO_DELIVERY_TARGET')
})

test('finalize：外部网盘链接 → external 且原样返回', () => {
  const c = deliveryChoiceOf({ downloadUrl: ' https://pan.baidu.com/s/abc123 ' })
  assert.deepEqual(c, { kind: 'external', url: 'https://pan.baidu.com/s/abc123' })
})

test('finalize：非 http(s) 链接 → BAD_DELIVERY_URL', () => {
  for (const bad of ['ftp://x.com/a.zip', 'javascript:alert(1)', '取件码：1234', 'file:///d/a.png']) {
    assert.throws(() => deliveryChoiceOf({ downloadUrl: bad }), (e: { code?: string }) => e.code === 'BAD_DELIVERY_URL')
  }
})

test('finalize：选终稿 → files，重复 id 去重', () => {
  const c = deliveryChoiceOf({ finalFileIds: [ID, ID, 'g'.repeat(26)] })
  assert.deepEqual(c, { kind: 'files', ids: [ID, 'g'.repeat(26)] })
})

test('finalize：空数组/空 id 不算选终稿 → NO_DELIVERY_TARGET', () => {
  assert.throws(() => deliveryChoiceOf({ finalFileIds: [] }), (e: { code?: string }) => e.code === 'NO_DELIVERY_TARGET')
  assert.throws(() => FINALIZE_BODY.parse({ finalFileIds: [' '] }))
})

test('finalize：两个都传 → AMBIGUOUS_DELIVERY_TARGET', () => {
  assert.throws(
    () => deliveryChoiceOf({ downloadUrl: 'https://x.com/a.zip', finalFileIds: [ID] }),
    (e: { code?: string }) => e.code === 'AMBIGUOUS_DELIVERY_TARGET',
  )
})

test('FINALIZE_BODY 长度上限：url ≤512、ids ≤200 个', () => {
  assert.throws(() => FINALIZE_BODY.parse({ downloadUrl: 'x'.repeat(513) }))
  assert.throws(() =>
    FINALIZE_BODY.parse({ finalFileIds: Array.from({ length: 201 }, () => ID) }),
  )
})
