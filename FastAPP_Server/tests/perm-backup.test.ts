import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { installFakeDb } from './support/fakeDb'

/**
 * 审计第三轮第 3 条：permGuard 未登记备份导入。
 *
 * 修复前 `POST /api/admin/backup/import` 在 AREA 里没有权限域，permByPath 的
 * fail-closed 规则把它判成 UNMAPPED_WRITE 403 —— 连 admin 也用不了。
 * 修法：把 /backup、/restore 登记成 content:write（备份导入=高危"改内容"写操作），
 * 同时保留 fail-closed 策略不动。
 *
 * 测试分两层：
 *   1. 纯函数 permForPath / perms（无需 DB）
 *   2. 真 permByPath 中间件 + 内存假库（覆盖 admin 通过 / photographer 无权限 403 /
 *      未登记写接口仍 fail-closed / 停用账号）
 */

/** 从 tests/ 往上找仓库根（tests → FastAPP_Server），与其它测试同款 */
function read(rel: string): string {
  let dir = __dirname
  for (let i = 0; i < 6; i += 1) {
    try {
      return readFileSync(join(dir, rel), 'utf8')
    } catch {
      /* 继续往上 */
    }
    dir = dirname(dir)
  }
  throw new Error(`找不到文件：${rel}`)
}

type FakeUserRow = { role: string; permissions: unknown; disabled: number }

const db = installFakeDb({ users: {} as Record<string, FakeUserRow> })
db.on(/SELECT role, permissions, disabled FROM users WHERE id = \?/, (_sql, params) => {
  const row = (db.state.users as Record<string, FakeUserRow>)[params[0] as string]
  return row ? [row] : []
})

// 必须在 installFakeDb 之后 require：permGuard 的 one 要指向假库
const { forgetPerms, permByPath, permForPath } = require('../src/lib/permGuard') as typeof import('../src/lib/permGuard')
const { PERMISSIONS, normalizePerms } = require('../src/lib/perms') as typeof import('../src/lib/perms')

type NextCall = { err?: Error & { code?: string; status?: number } }

async function runPerm(userId: string | null, method: string, path: string): Promise<NextCall[]> {
  const calls: NextCall[] = []
  const req = { user: userId ? { id: userId } : undefined, method, path } as any
  const res = {} as any
  const next = (err?: any) => {
    calls.push(err ? { err } : {})
  }
  await permByPath(req, res, next as any)
  return calls
}

test('permForPath：备份导入/恢复登记为 content:write，写接口仍 fail-closed（第 3 条）', () => {
  assert.deepEqual(permForPath('POST', '/backup/import'), { permission: 'content:write' })
  assert.deepEqual(permForPath('POST', '/backup/restore'), { permission: 'content:write' })
  // 备份导出是 GET，content 没有 read 点 → 退回 write 点（能改的人才能看/导出）
  assert.deepEqual(permForPath('GET', '/backup/export'), { permission: 'content:write' })
  assert.deepEqual(permForPath('DELETE', '/restore'), { permission: 'content:write' })

  // 之前的既有行为不回归
  assert.deepEqual(permForPath('POST', '/orders/x/finalize'), { permission: 'order:write' })
  // 未登记的写接口继续默认拒绝
  assert.deepEqual(permForPath('POST', '/not-registered/op'), { deny: true })
  // 未登记的读接口仍放行（admin 的 GET /diag 之类），策略没被改
  assert.equal(permForPath('GET', '/diag'), null)
})

test('权限点：content:write 在清单里，admin 默认必有，摄影师可按覆盖收回', () => {
  assert.ok((PERMISSIONS as readonly string[]).includes('content:write'))
  assert.ok(normalizePerms(undefined, 'admin').includes('content:write'))
  // 角色默认是"覆盖"：个人 permissions 显式给一组没 content:write 的，就不含
  assert.ok(!normalizePerms(['order:read'], 'photographer').includes('content:write'))
  assert.ok(normalizePerms([], 'photographer').length === 0)
})

test('permByPath：admin 能进备份导入，摄影师无权限 403，未登记写仍 fail-closed', async (t) => {
  const users = db.state.users as Record<string, FakeUserRow>
  users.admin = { role: 'admin', permissions: null, disabled: 0 }
  users.photo = { role: 'photographer', permissions: ['order:read'], disabled: 0 }
  users.off = { role: 'admin', permissions: null, disabled: 1 }
  forgetPerms('admin')
  forgetPerms('photo')
  forgetPerms('off')

  await t.test('admin POST /backup/import → 通过（修复前这里 UNMAPPED_WRITE 403）', async () => {
    const calls = await runPerm('admin', 'POST', '/backup/import')
    assert.equal(calls.length, 1)
    assert.equal(calls[0]!.err, undefined)
  })

  await t.test('admin GET /backup/export → 通过', async () => {
    const calls = await runPerm('admin', 'GET', '/backup/export')
    assert.equal(calls.length, 1)
    assert.equal(calls[0]!.err, undefined)
  })

  await t.test('photographer 无 content:write → 403 NO_PERMISSION', async () => {
    const calls = await runPerm('photo', 'POST', '/backup/import')
    assert.equal(calls.length, 1)
    assert.equal(calls[0]!.err?.status, 403)
    assert.equal(calls[0]!.err?.code, 'NO_PERMISSION')
  })

  await t.test('未登记写接口仍 fail-closed：admin 也 403 UNMAPPED_WRITE', async () => {
    const calls = await runPerm('admin', 'POST', '/not-registered/op')
    assert.equal(calls.length, 1)
    assert.equal(calls[0]!.err?.status, 403)
    assert.equal(calls[0]!.err?.code, 'UNMAPPED_WRITE')
  })

  await t.test('停用账号 → 403 ACCOUNT_DISABLED', async () => {
    const calls = await runPerm('off', 'POST', '/backup/import')
    assert.equal(calls.length, 1)
    assert.equal(calls[0]!.err?.status, 403)
    assert.equal(calls[0]!.err?.code, 'ACCOUNT_DISABLED')
  })

  await t.test('路由层仍要求 admin：backup 路由保留 requireAdmin（纵深防御）', () => {
    const src = read('src/routes/backup.ts')
    assert.match(src, /requireAdmin/)
    const index = read('src/index.ts')
    assert.match(index, /admin\/backup/)
  })
})
