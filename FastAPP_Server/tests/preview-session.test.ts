import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PREVIEW_CODE_TTL_MS,
  consumePreviewCode,
  issuePreviewCode,
  issuePreviewSession,
  previewSessionToken,
} from '../src/lib/previewCode'

/**
 * 预览一次性码（需求 P1：iframe 里不再出现 30 天后台 JWT）。
 *
 * 断言的是 src/lib/previewCode.ts 的"用后即焚 + 5 分钟过期"语义：
 *   - 同一个 code 第二次换 token 必须失败（重放防护）
 *   - 超过 TTL 必须失败
 *   - code 本身不能长得像 JWT（不含 `eyJ` 开头的 base64 段）
 *   - 页面会话码可以重复用，但 30 分钟后失效
 */

const BASE = 1_800_000_000_000

test('preview session: 一次性码只能用一次', () => {
  const code = issuePreviewCode('admin-jwt-like-token', BASE)
  assert.equal(typeof code, 'string')
  assert.ok(code.length >= 16, 'code 长度应足够随机')
  assert.ok(!code.startsWith('eyJ'), 'code 不应该是 JWT（JWT 以 eyJ 开头）')

  assert.equal(consumePreviewCode(code, BASE + 1000), 'admin-jwt-like-token')
  // 第二次：无论怎么等，都不该再换出令牌
  assert.equal(consumePreviewCode(code, BASE + 2000), null)
})

test('preview session: 过期码失效', () => {
  const code = issuePreviewCode('tk', BASE)
  const afterTtl = BASE + PREVIEW_CODE_TTL_MS + 1
  assert.equal(consumePreviewCode(code, afterTtl), null)
  // 过期判定后 code 也应被清掉，不会因为 "先用过一次" 而残留
  assert.equal(consumePreviewCode(code, BASE), null)
  assert.equal(PREVIEW_CODE_TTL_MS, 5 * 60_000)
})

test('preview session: 不存在的 code 返回 null', () => {
  assert.equal(consumePreviewCode('does-not-exist', BASE), null)
  assert.equal(consumePreviewCode('', BASE), null)
})

test('preview session: 页面会话码可重复使用，但 30 分钟后失效', () => {
  const token = 'backend-jwt-payload'
  const code = issuePreviewSession(token, undefined, BASE)
  assert.ok(!code.startsWith('eyJ'))
  assert.equal(previewSessionToken(code, BASE + 1000), token)
  assert.equal(previewSessionToken(code, BASE + 60_000), token, '30 分钟内应可重复取')
  assert.equal(previewSessionToken(code, BASE + 30 * 60_000 + 1), null)
  assert.equal(previewSessionToken('nope', BASE), null)
})

test('preview session: 两个 code 互相独立（互不复用）', () => {
  const a = issuePreviewCode('token-a', BASE)
  const b = issuePreviewCode('token-b', BASE)
  assert.notEqual(a, b)
  assert.equal(consumePreviewCode(a, BASE), 'token-a')
  assert.equal(consumePreviewCode(b, BASE), 'token-b')
  // b 被 a 的消费影响？不应该
  assert.equal(consumePreviewCode(a, BASE), null)
})
