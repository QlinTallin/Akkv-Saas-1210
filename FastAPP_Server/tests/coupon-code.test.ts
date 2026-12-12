/**
 * 审计第 11 条（P2）：券码随机性。
 *
 * 修复前：券码用 Math.random() 生成。Math.random 是可预测的伪随机，
 * 知道几个码就能推算后续码，等于把「谁拿到谁用」的 CDK 变成准公开信息。
 *
 * 修复后：改用 node:crypto 的 randomInt（CSPRNG，且无取模偏差），
 * 保持 8 位大写字母数字、唯一性冲突最多重试 5 次，5 次仍冲突返回 CODE_GENERATE_FAILED。
 * 本测试覆盖生成器纯函数 + 源码形态。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { COUPON_CODE_LENGTH, couponCodeWithPrefix, randomCouponCode } from '../src/routes/adminCoupons'

function read(file: string): string {
  let dir = process.cwd()
  for (let i = 0; i < 5; i += 1) {
    try {
      return readFileSync(path.join(dir, file), 'utf8')
    } catch {
      dir = path.dirname(dir)
    }
  }
  throw new Error(`找不到 ${file}`)
}

const source = read('src/routes/adminCoupons.ts')

test('券码只含大写字母数字且长度 8', () => {
  assert.equal(COUPON_CODE_LENGTH, 8)
  for (let i = 0; i < 100; i += 1) {
    const code = randomCouponCode()
    assert.equal(code.length, 8, `券码长度必须 8：${code}`)
    assert.match(code, /^[A-Z0-9]{8}$/, `券码只能是大写字母数字：${code}`)
  }
  // 前缀模式同样补足 8 位（后台配置的 prefix + 随机字符）
  const prefixed = couponCodeWithPrefix('QZP')
  assert.equal(prefixed.length, 8)
  assert.match(prefixed, /^QZP[A-Z0-9]{5}$/)
})

test('券码随机性来自 crypto.randomInt，代码里不再有 Math.random', () => {
  assert.match(source, /import \{ randomInt \} from 'node:crypto'/)
  assert.match(source, /randomInt\(ALPHABET\.length\)/)
  assert.equal(/Math\.random\s*\(/.test(source), false, '券码生成不得再使用 Math.random')
})

test('券码唯一性：大量生成不重复（8 位空间下碰撞概率可忽略）', () => {
  const seen = new Set<string>()
  for (let i = 0; i < 300; i += 1) seen.add(randomCouponCode())
  assert.equal(seen.size, 300, '300 个券码不应出现重复')
})

test('唯一性冲突最多重试 5 次，仍冲突返回 CODE_GENERATE_FAILED', () => {
  // 只重试唯一键冲突，其它数据库错误直接抛
  assert.match(source, /for \(let attempt = 0; attempt < 5; attempt \+= 1\)/)
  assert.match(source, /\(e as \{ code\?: string \}\)\.code !== 'ER_DUP_ENTRY'\) throw e/)
  assert.match(source, /throw ApiError\.conflict\('券码生成连续冲突，请稍后重试', 'CODE_GENERATE_FAILED'\)/)
  // 生成时用 INSERT 唯一键兜底，而不是先 SELECT 再 INSERT（有并发窗口）
  assert.match(source, /INSERT INTO coupon_codes \(code, coupon_id, status\) VALUES \(\?,\?,/)
  assert.match(source, /inserted = true/)
})
