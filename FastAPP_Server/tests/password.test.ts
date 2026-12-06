import test from 'node:test'
import assert from 'node:assert/strict'
import { hashPassword, verifyPassword } from '../src/lib/password'

test('密码哈希是 scrypt$salt$hash 三段，同一密码两次盐不同', () => {
  const a = hashPassword('abc123')
  const b = hashPassword('abc123')
  assert.match(a, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/)
  assert.notEqual(a, b) // 随机盐，不能是固定哈希
  assert.equal(verifyPassword('abc123', a), true)
  assert.equal(verifyPassword('abc123', b), true)
})

test('错误密码校验失败', () => {
  const stored = hashPassword('secret6')
  assert.equal(verifyPassword('secret7', stored), false)
  assert.equal(verifyPassword('', stored), false)
})

test('没设置过密码（null/undefined/空串/脏数据）一律视为校验失败，不抛异常', () => {
  assert.equal(verifyPassword('abc123', null), false)
  assert.equal(verifyPassword('abc123', undefined), false)
  assert.equal(verifyPassword('abc123', ''), false)
  assert.equal(verifyPassword('abc123', 'not-a-hash'), false)
  assert.equal(verifyPassword('abc123', 'scrypt$abcd$ef'), false)
})

test('超长密码也能存能校验（不崩）', () => {
  const long = 'x'.repeat(200)
  const stored = hashPassword(long)
  assert.equal(verifyPassword(long, stored), true)
  assert.equal(verifyPassword('x'.repeat(199), stored), false)
})
