import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { config } from '../src/config'
import { tenantId, tenantWhere, withTenant } from '../src/lib/tenant'

/**
 * 审计第 2 条：多租户隔离不完整。
 *
 * 核实结论：`sql/003_tenancy.sql` 只给表加了 tenant_id 列 + 索引，注释里写明
 * "业务 SQL 还没带隔离"；实际也只有极少数地方带。单租户（t-default）部署下
 * 不会串数据，但多租户上线就是跨店读写。这里覆盖：
 *   1. 租户上下文/拼 SQL 的纯函数；
 *   2. 已修的高危链路（订单/排期/优惠券/统计）源码里确实带了 tenant_id。
 * 剩余未覆盖的表在最终报告的「仍未修」清单里列明。
 */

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

test('租户上下文：默认 t-default，单租户行为不变', () => {
  assert.equal(tenantId(), config.tenantId)
  assert.equal(typeof tenantId(), 'string')
  assert.ok(tenantId().length > 0)
})

test('租户 SQL 片段：带/不带表别名都能拼对', () => {
  const plain = tenantWhere()
  assert.equal(plain.sql, 'tenant_id = ?')
  assert.equal(plain.param, config.tenantId)
  const aliased = tenantWhere('o')
  assert.equal(aliased.sql, 'o.tenant_id = ?')
  assert.equal(withTenant('', 'c').sql, 'WHERE c.tenant_id = ?')
  assert.equal(withTenant('WHERE active = 1').sql, 'WHERE active = 1 AND tenant_id = ?')
  assert.equal(withTenant('WHERE a = ?', 'c').sql, 'WHERE a = ? AND c.tenant_id = ?')
})

test('订单读路径带租户：客户列表/详情、商家详情都按 tenant_id 过滤', () => {
  const orders = read('src/routes/orders.ts')
  assert.match(orders, /WHERE id = \? AND tenant_id = \?/)
  assert.match(orders, /WHERE user_id = \? AND tenant_id = \?/)
  const admin = read('src/routes/admin.ts')
  assert.match(admin, /FROM orders WHERE id = \? AND tenant_id = \? LIMIT 1/)
  assert.match(admin, /where\.push\('tenant_id = \?'\)/)
})

test('排期/优惠券/统计已带租户过滤（高危串店链路）', () => {
  const schedule = read('src/services/schedule.ts')
  assert.match(schedule, /FROM orders[\s\S]{0,200}tenant_id = \?/)
  assert.match(schedule, /FROM schedule_windows[\s\S]{0,200}tenant_id = \?/)
  assert.match(schedule, /FROM schedule_days[\s\S]{0,200}tenant_id = \?/)

  const coupons = read('src/routes/coupons.ts')
  assert.match(coupons, /SELECT \* FROM coupons[\s\S]{0,160}tenant_id = \?/)
  assert.match(coupons, /FROM user_coupons uc[\s\S]{0,300}c\.tenant_id = \?/)

  const stats = read('src/routes/adminStats.ts')
  assert.match(stats, /where\.push\('tenant_id = \?'\)/)
})

test('设备/内容（首页与后台）已带租户过滤', () => {
  const site = read('src/routes/site.ts')
  assert.match(site, /FROM packages WHERE active = 1 AND tenant_id = \?/)
  assert.match(site, /FROM photos WHERE tenant_id = \?/)
  assert.match(site, /FROM comic_cons WHERE tenant_id = \?/)
  assert.match(site, /FROM equipment WHERE tenant_id = \?/)
  assert.match(site, /FROM partners WHERE tenant_id = \?/)
  assert.match(site, /FROM notices WHERE tenant_id = \?/)
  assert.match(site, /FROM photographers WHERE tenant_id = \?/)

  const misc = read('src/routes/misc.ts')
  assert.match(misc, /FROM notices WHERE tenant_id = \?/)
  assert.match(misc, /FROM equipment WHERE tenant_id = \?/)

  const content = read('src/routes/adminContent.ts')
  assert.match(content, /FROM packages WHERE tenant_id = \?/)
  assert.match(content, /FROM equipment WHERE tenant_id = \?/)
  assert.match(content, /FROM photos WHERE tenant_id = \?/)
})

test('客户（补录用 users 检索）按租户过滤', () => {
  const admin = read('src/routes/admin.ts')
  assert.match(admin, /u\.role = 'customer' AND u\.tenant_id = \? AND \(u\.phone LIKE \?/)
  assert.match(admin, /u\.is_placeholder = 1 AND u\.tenant_id = \?/)
  assert.match(admin, /FROM orders o WHERE o\.user_id = u\.id AND o\.tenant_id = \?/)
})

test('写路径带租户：建单/改签/排期 upsert 都写入 tenant_id', () => {
  const admin = read('src/routes/admin.ts')
  assert.match(admin, /INSERT INTO schedule_slots \(id, date, photographer, start_time, end_time, capacity, booked, tenant_id\)/)
  assert.match(admin, /INSERT INTO schedule_days \(id, date, photographer, status, note, mode, tenant_id\)/)
  const schedule = read('src/services/schedule.ts')
  assert.match(schedule, /INSERT INTO schedule_slots \(id, date, photographer, start_time, end_time, capacity, booked, tenant_id\)/)
  const orders = read('src/routes/orders.ts')
  assert.match(orders, /INSERT INTO orders \([\s\S]{0,600}tenant_id/)
})
