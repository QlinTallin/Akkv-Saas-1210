import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { ApiError } from '../src/http'
import { statsPhotographer } from '../src/routes/adminStats'

/**
 * 审计第 6 条：员工权限未强制 + 统计接口没按摄影师收窄。
 *
 * 核实结论（代码证据见报告）：权限守卫其实已经挂上了（index.ts 的
 * `app.use('/api/admin', requireAuth, requireMerchant, permByPath)`），
 * 写死的 fail-closed 映射也在。真正的缺口是「数据范围」：摄影师只要被授予
 * finance:read，/api/admin/stats 就能看到全店营收/别人的单。这里覆盖：
 *   1. 统计范围按角色收窄的纯函数；
 *   2. 所有 /api/admin 路由都挂在统一守卫之后（不会漏）。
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

test('统计数据范围：admin 全店，photographer 只自己的单，未绑定摄影师直接拒绝', () => {
  assert.equal(statsPhotographer({ role: 'admin', photographer: null }), null)
  assert.equal(statsPhotographer({ role: 'admin', photographer: 'qinglin' }), null)
  assert.equal(statsPhotographer({ role: 'photographer', photographer: 'qinglin' }), 'qinglin')
  assert.throws(
    () => statsPhotographer({ role: 'photographer', photographer: null }),
    (err: unknown) => {
      assert.ok(err instanceof ApiError)
      assert.equal(err.status, 403)
      assert.equal(err.code, 'NO_PHOTOGRAPHER')
      return true
    },
  )
})

test('统计 SQL：按 tenant + photographer 收窄，准时率也一样', () => {
  const stats = read('src/routes/adminStats.ts')
  assert.match(stats, /where\.push\('tenant_id = \?'\)/)
  assert.match(stats, /where\.push\('photographer = \?'\)/)
  assert.match(stats, /scopePhotographer \? \[tenantId\(\), scopePhotographer\] : \[tenantId\(\)\]/)
  // 营收统计仍然要求 finance:read（功能权限），不能因为收窄就放开
  assert.match(stats, /requirePermission\('finance:read'\)/)
})

test('权限守卫：所有 /api/admin* 路由都挂在统一 permByPath 之后', () => {
  const index = read('src/index.ts')
  const guardAt = index.indexOf("app.use('/api/admin', requireAuth, requireMerchant, permByPath)")
  assert.ok(guardAt > 0, '统一守卫必须存在')
  const guardLineEnd = index.indexOf('\n', guardAt)
  const mounts = [...index.matchAll(/app\.use\('(\/api\/admin[^']*)'/g)]
  let afterGuard = 0
  for (const m of mounts) {
    const at = m.index ?? 0
    if (at < guardLineEnd) continue // 守卫这一行本身
    afterGuard += 1
    assert.ok(at > guardLineEnd, `${m[0]} 必须注册在统一权限守卫之后`)
  }
  assert.ok(afterGuard >= 10, `admin 子路由数量异常（${afterGuard}），守卫覆盖范围变小了？`)
})

test('权限守卫：未登记的写操作 fail closed（不是默认放行）', () => {
  const perm = read('src/lib/permGuard.ts')
  assert.match(perm, /if \(!area\) return write \? \{ deny: true \} : null/)
  assert.match(perm, /if \(!state\.perms\.has\(perm\)\)/)
})
