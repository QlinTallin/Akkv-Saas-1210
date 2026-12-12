/**
 * 审计第 12 条（P2）：定金规则统一。
 *
 * 修复前：服务端 lib/money.ts 默认 30%、无下限；种子/运营 settings 里写着 50 元下限；
 * 小程序 shared/pricing.ts 又硬编码 MIN_DEPOSIT_CENTS=5000，同一个套餐三处可能算出三个定金。
 *
 * 修复后：
 *   · 服务端 money.depositRuleFrom 是唯一解析入口，默认 30% / 无下限，比例从 settings 读；
 *   · 新增 POST /api/site/quote，返回 { deposit, total, discount }（以及 subtotal/balance/规则本身）；
 *   · 小程序只把接口返回值当金额来源（shared/pricing 仅作接口未返回时的兜底，公式保持一致）；
 *   · 种子与迁移把旧的 50 元下限修正为 0。
 * 本测试覆盖纯函数一致性 + 路由/前端接线（本机没有 MySQL）。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import {
  DEFAULT_DEPOSIT_RULE,
  calcAmounts,
  couponDiscount,
  depositRuleFrom,
  subtotalOf,
} from '../src/lib/money'
// 直接引入小程序端同一份公式，验证两边逐分一致（tsx 会转译 TS，类型导入会被擦除）
import {
  DEFAULT_DEPOSIT_RULE as FRONTEND_DEFAULT_RULE,
  MIN_DEPOSIT_CENTS as FRONTEND_MIN_DEPOSIT_CENTS,
  calcAmounts as frontendCalcAmounts,
} from '../../FastAPP_New/src/shared/pricing'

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

const siteRoute = read('src/routes/site.ts')
const seed = read('sql/002_seed.sql')
const migration = read('sql/027_refund_pending_and_deposit_rule.sql')

test('默认定金规则：服务端 30% / 无下限，与小程序兜底常量一致', () => {
  assert.equal(DEFAULT_DEPOSIT_RULE.rate, 0.3)
  assert.equal(DEFAULT_DEPOSIT_RULE.minDepositCents, 0)
  assert.equal(FRONTEND_DEFAULT_RULE.rate, 0.3)
  assert.equal(FRONTEND_MIN_DEPOSIT_CENTS, 0)
  assert.equal(FRONTEND_DEFAULT_RULE.minDepositCents, 0)
})

test('settings 解析：缺字段/坏数据回落默认 30%，运营改比例后全链路跟随', () => {
  // 正常配置
  assert.deepEqual(depositRuleFrom({ depositRate: 0.5, minDepositCents: 1000 }), {
    rate: 0.5,
    minDepositCents: 1000,
  })
  // JSON 字符串（mysql2 的 JSON 列可能以字符串返回）
  assert.deepEqual(depositRuleFrom('{"depositRate":0.4,"minDepositCents":0}'), {
    rate: 0.4,
    minDepositCents: 0,
  })
  // 坏数据不抛错：下单不能因为运营填错格式而全挂
  for (const raw of [null, undefined, '', 'not-json', {}, { depositRate: 'x' }, { depositRate: NaN }]) {
    assert.deepEqual(depositRuleFrom(raw), DEFAULT_DEPOSIT_RULE)
  }
  // 比例夹在 [0,1]，下限不为负
  assert.equal(depositRuleFrom({ depositRate: 5 }).rate, 1)
  assert.equal(depositRuleFrom({ depositRate: -1 }).rate, 0)
  assert.equal(depositRuleFrom({ depositRate: 0.3, minDepositCents: -500 }).minDepositCents, 0)
  // 老库里的 50 元下限仍按库值生效（迁移会把它修正为 0，不静默篡改运营配置）
  assert.equal(depositRuleFrom({ depositRate: 0.3, minDepositCents: 5000 }).minDepositCents, 5000)
})

test('同一 settings 下服务端与「前端公式」逐分一致（定金/应付/尾款/优惠）', () => {
  const settings = { depositRate: 0.3, minDepositCents: 0, onlineEnabled: true }
  const rule = depositRuleFrom(settings)
  const frontendRule = { rate: settings.depositRate, minDepositCents: settings.minDepositCents }

  for (const subtotal of [0, 100, 2500, 8800, 23800, 44000, 128800]) {
    for (const discount of [0, 3000, 10000]) {
      const server = calcAmounts(subtotal, discount, rule)
      const frontend = frontendCalcAmounts(subtotal, discount, frontendRule)
      assert.deepEqual(
        { total: server.total, discount: server.discount, deposit: server.deposit, balance: server.balance },
        { total: frontend.total, discount: frontend.discount, deposit: frontend.deposit, balance: frontend.balance },
        `subtotal=${subtotal} discount=${discount} 两端金额不一致`,
      )
    }
  }
})

test('同一 settings 下服务端报价与前端兜底：全量套餐组合一致（团队按人数、摄影师差异价）', () => {
  const settings = { depositRate: 0.3, minDepositCents: 0 }
  const packages = [
    { price: 23800, priceXiaqi: 26800, perPerson: false },
    { price: 8800, priceXiaqi: null, perPerson: true },
  ]
  for (const pkg of packages) {
    for (const photographer of ['qinglin', 'xiaqi']) {
      for (const guestCount of [1, 2, 5]) {
        const subtotal = subtotalOf({ price: pkg.price, priceXiaqi: pkg.priceXiaqi, perPerson: pkg.perPerson }, photographer, guestCount)
        const coupon = { id: 'c', type: 'amount' as const, value: 3000, minAmount: 0 }
        const discount = couponDiscount(coupon, subtotal)
        const server = calcAmounts(subtotal, discount, depositRuleFrom(settings))
        const frontend = frontendCalcAmounts(subtotal, discount, {
          rate: settings.depositRate,
          minDepositCents: settings.minDepositCents,
        })
        assert.deepEqual(
          { total: server.total, discount: server.discount, deposit: server.deposit, balance: server.balance },
          { total: frontend.total, discount: frontend.discount, deposit: frontend.deposit, balance: frontend.balance },
        )
      }
    }
  }
})

test('/api/site/quote 返回 { deposit, total, discount }，且与服务端同一函数', () => {
  assert.match(siteRoute, /siteRouter\.post\(\s*'\/quote'/)
  assert.match(siteRoute, /const rule = await loadDepositRule\(\)/)
  assert.match(siteRoute, /const amounts = calcAmounts\(subtotal, discount, rule\)/)
  assert.match(siteRoute, /depositRate: rule\.rate/)
  assert.match(siteRoute, /minDepositCents: rule\.minDepositCents/)
  // 响应里三个关键字段都在
  for (const key of ['subtotal', 'discount', 'total', 'deposit', 'balance']) {
    assert.match(siteRoute, new RegExp(`\\b${key},`), `quote 响应缺 ${key}`)
  }
})

test('小程序改取接口返回值：常量下限改 0，useBookingDraft 调 api.quote 并降级兜底', () => {
  const pricing = read('../FastAPP_New/src/shared/pricing.ts')
  const hook = read('../FastAPP_New/src/hooks/useBookingDraft.ts')
  const endpoints = read('../FastAPP_New/src/api/endpoints.ts')
  const apiIndex = read('../FastAPP_New/src/api/index.ts')
  const mock = read('../FastAPP_New/src/api/mock/index.ts')

  assert.match(pricing, /export const MIN_DEPOSIT_CENTS = 0/)
  assert.match(endpoints, /siteQuote: '\/api\/site\/quote'/)
  assert.match(apiIndex, /quote: \(input: QuoteInput\)/)
  assert.match(hook, /api\.quote\(\{ packageId, photographer, guestCount \}\)/)
  assert.match(hook, /quote\.data \?\?/)
  // mock 模式也要能报价，否则本地开发金额直接报错
  assert.match(mock, /method === 'POST' && path === '\/api\/site\/quote'/)
})

test('种子与迁移统一为无下限：新库 0，老库 5000 一次性修正', () => {
  assert.match(seed, /'payment', JSON_OBJECT\('depositRate', 0\.3, 'minDepositCents', 0, 'onlineEnabled', true\)/)
  assert.match(migration, /JSON_SET\(v, '\$\.minDepositCents', 0\)/)
  assert.match(migration, /WHERE k = 'payment'/)
  // 只修正仍为旧默认值 5000 的库，运营自己配的值不动
  assert.match(migration, /JSON_EXTRACT\(v, '\$\.minDepositCents'\) = 5000/)
})
