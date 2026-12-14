import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../src/http'
import {
  PHONE_CODE_LOCK_MINUTES,
  PHONE_CODE_MAX_ATTEMPTS,
  checkPhoneCode,
  phoneCodeError,
  type PhoneCodeRow,
} from '../src/lib/phoneCode'

/**
 * 审计第三轮第 1 条（规则层）：验证码 5 分钟有效 / 一次性 / 错 5 次锁 10 分钟。
 * 这里只测纯状态机（路由级行为见 tests/bind-phone-code.test.ts）。
 */

const okRow: PhoneCodeRow = { code: '1234', attempts: 0, locked: 0, expired: 0 }

test('phoneCode 规则：没发过 / 过期 / 锁定 / 正确 / 错误', () => {
  assert.deepEqual(checkPhoneCode(null, '1234'), { kind: 'not_sent' })
  assert.deepEqual(checkPhoneCode({ ...okRow, expired: 1 }, '1234'), { kind: 'expired' })
  // 锁定优先于过期与码内容：锁定期内即使码对也不放行
  assert.deepEqual(checkPhoneCode({ ...okRow, locked: 1 }, '1234'), { kind: 'locked' })
  assert.deepEqual(checkPhoneCode({ ...okRow, expired: 1, locked: 1 }, '1234'), { kind: 'locked' })
  assert.deepEqual(checkPhoneCode(okRow, '1234'), { kind: 'ok' })
  // 输入两侧空白容忍（用户手输/粘贴常见）
  assert.deepEqual(checkPhoneCode(okRow, ' 1234 '), { kind: 'ok' })
  assert.deepEqual(checkPhoneCode(okRow, '9999'), { kind: 'wrong', attempts: 1, lock: false })
})

test('phoneCode 规则：错满 5 次触发 10 分钟锁', () => {
  assert.equal(PHONE_CODE_MAX_ATTEMPTS, 5)
  assert.equal(PHONE_CODE_LOCK_MINUTES, 10)
  // 第 4 次错：还不锁
  assert.deepEqual(checkPhoneCode({ ...okRow, attempts: 3 }, '0000'), { kind: 'wrong', attempts: 4, lock: false })
  // 第 5 次错：锁
  assert.deepEqual(checkPhoneCode({ ...okRow, attempts: 4 }, '0000'), { kind: 'wrong', attempts: 5, lock: true })
  // 老数据 attempts 已到 5 但还没有 locked_until 列：按锁处理
  assert.deepEqual(checkPhoneCode({ ...okRow, attempts: 5 }, '1234'), { kind: 'locked' })
})

test('phoneCode 规则：每种失败映射到 400 + 稳定 code，前端可据 code 提示', () => {
  const cases: Array<[Parameters<typeof checkPhoneCode>[0], string, string]> = [
    [null, '1234', 'CODE_NOT_SENT'],
    [{ ...okRow, expired: 1 }, '1234', 'CODE_EXPIRED'],
    [{ ...okRow, locked: 1 }, '1234', 'TOO_MANY_ATTEMPTS'],
    [okRow, '9999', 'CODE_WRONG'],
  ]
  for (const [row, input, code] of cases) {
    const verdict = checkPhoneCode(row, input)
    assert.notEqual(verdict.kind, 'ok')
    const err = phoneCodeError(verdict as Exclude<typeof verdict, { kind: 'ok' }>)
    assert.ok(err instanceof ApiError)
    assert.equal(err.status, 400)
    assert.equal(err.code, code)
  }
})
