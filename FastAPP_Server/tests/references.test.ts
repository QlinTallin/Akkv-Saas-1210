import test from 'node:test'
import assert from 'node:assert/strict'
import {
  REFERENCE_MAX_FILES,
  byOfRole,
  canAddReferences,
  referenceBodySchema,
  referenceUrlsOf,
} from '../src/lib/references'

// bug5（用户原话）：客户传他想拍的图/想法，商家传他想拍的图/想法，两边合成拍摄计划。
// 契约：order_files kind='reference' + order_messages stage='brief'；
// by 一律由 created_by 的角色判定（customer / studio），不信前端。
// 这里锁存取控制与入参归一化（DB 写入由 curl 集成验证覆盖）。

const customer = { id: 'u-customer', role: 'customer' }
const otherCustomer = { id: 'u-other' }
const studio = { id: 'u-admin', role: 'admin' }
const photographer = { id: 'u-photo', role: 'photographer' }

test('byofRole：admin/photographer → studio，customer/未知 → customer', () => {
  assert.equal(byOfRole('admin'), 'studio')
  assert.equal(byOfRole('photographer'), 'studio')
  assert.equal(byOfRole('customer'), 'customer')
  assert.equal(byOfRole(null), 'customer')
  assert.equal(byOfRole(undefined), 'customer')
})

test('客户只能往自己的单里传参考资料（别人的单一律 false）', () => {
  assert.equal(canAddReferences('u-customer', customer), true)
  assert.equal(canAddReferences('u-other', customer), false)
  assert.equal(canAddReferences('u-customer', otherCustomer), false)
})

test('商家（admin/photographer）可写，但归属由 assertOwnOrder 另管', () => {
  assert.equal(canAddReferences('u-customer', studio), true)
  assert.equal(canAddReferences('u-customer', photographer), true)
})

test('未知角色（如 guest）不能传', () => {
  assert.equal(canAddReferences('u-customer', { id: 'u-customer', role: 'guest' }), false)
})

test('urls / images 两种字段名合并去重保持顺序', () => {
  assert.deepEqual(referenceUrlsOf({ urls: ['a', 'b'], images: ['b', 'c'] }), ['a', 'b', 'c'])
  assert.deepEqual(referenceUrlsOf({}), [])
})

test('入参校验：最多 20 张，URL 必须非空字符串，note 最长 2000', () => {
  const urls = Array.from({ length: REFERENCE_MAX_FILES }, (_, i) => `https://x/${i}.jpg`)
  assert.equal(referenceBodySchema.safeParse({ urls }).success, true)
  assert.equal(referenceBodySchema.safeParse({ urls: [...urls, 'https://x/overflow.jpg'] }).success, false)
  assert.equal(referenceBodySchema.safeParse({ urls: [''] }).success, false)
  assert.equal(referenceBodySchema.safeParse({ note: 'x'.repeat(2001) }).success, false)
  assert.equal(referenceBodySchema.safeParse({ urls: ['u'], note: '想拍逆光' }).success, true)
})
