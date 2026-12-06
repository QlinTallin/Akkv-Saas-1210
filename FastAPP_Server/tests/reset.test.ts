import assert from 'node:assert/strict'
import test from 'node:test'
import {
  KEEP_COUNTS,
  RESET_STEPS,
  parseArgs,
  runReset,
  type ResetDb,
} from '../scripts/reset-test-data'

/**
 * 假库：记录每一条 SQL，不连 MySQL。
 * resolveCount 按表名给数；已执行 DELETE 的表返回 0，模拟真实清空后的计数。
 */
class FakeDb implements ResetDb {
  calls: string[] = []
  deleted = new Set<string>()
  failOn: string | null = null

  async query<T = Record<string, unknown>>(sql: string): Promise<T[]> {
    this.calls.push(`query ${sql}`)
    if (sql.includes('SUM(size)')) return [{ n: 3, bytes: 2048 }] as T[]
    const table = /FROM\s+(\w+)/i.exec(sql)?.[1] ?? ''
    let n = 5
    if (table === 'orders') n = this.deleted.has('orders') ? 0 : 3
    else if (sql.includes("role = 'customer'")) n = this.deleted.has('customers') ? 0 : 2
    else if (table === 'packages') n = 4
    else if (table === 'users') n = 2
    return [{ n }] as T[]
  }

  async exec(sql: string): Promise<number> {
    this.calls.push(`exec ${sql}`)
    if (this.failOn && sql.includes(this.failOn)) throw new Error('boom')
    const table = /DELETE FROM\s+(\w+)/i.exec(sql)?.[1] ?? ''
    this.deleted.add(sql.includes("role = 'customer'") ? 'customers' : table)
    return 7
  }

  async transaction<T>(fn: (db: ResetDb) => Promise<T>): Promise<T> {
    this.calls.push('begin')
    try {
      const out = await fn(this)
      this.calls.push('commit')
      return out
    } catch (e) {
      this.calls.push('rollback')
      throw e
    }
  }
}

function logs(): { lines: string[]; log: (s: string) => void } {
  const lines: string[] = []
  return { lines, log: (s: string) => lines.push(s) }
}

test('dry-run 只读：不发任何 DELETE / 事务写操作', async () => {
  const db = new FakeDb()
  const { lines, log } = logs()
  const result = await runReset(db, { yes: false, log })

  assert.equal(result.dryRun, true)
  assert.ok(db.calls.some((c) => c.startsWith('query ')), 'dry-run 应该做 COUNT 查询')
  assert.ok(
    db.calls.every((c) => !c.startsWith('exec ')),
    `dry-run 不应执行任何写 SQL，实际：${db.calls.filter((c) => c.startsWith('exec ')).join(' | ')}`,
  )
  assert.ok(!db.calls.includes('commit'), 'dry-run 不应提交事务')
  assert.ok(!db.calls.includes('begin'), 'dry-run 不需要事务')

  // 每张要删的表都应出现在 dry-run 输出里
  for (const step of RESET_STEPS) {
    assert.ok(
      lines.some((l) => l.includes(step.key)),
      `dry-run 输出缺少 ${step.key}`,
    )
  }
  assert.ok(lines.some((l) => l.includes('DRY-RUN')))
  assert.ok(lines.some((l) => l.includes('未删除任何数据')))
  assert.ok(lines.some((l) => l.includes('不删磁盘文件')), '应提示 uploads 只删记录不删文件')
  assert.equal(result.steps.length, RESET_STEPS.length)
})

test('--yes 真删：严格按 RESET_STEPS 顺序执行，并且在事务内提交', async () => {
  const db = new FakeDb()
  const { lines, log } = logs()
  const result = await runReset(db, { yes: true, log })

  assert.equal(result.dryRun, false)
  const deletes = db.calls.filter((c) => c.startsWith('exec ')).map((c) => c.slice(5))
  assert.deepEqual(
    deletes,
    RESET_STEPS.map((s) => s.deleteSql),
    'DELETE 顺序必须与 RESET_STEPS（外键顺序）一致',
  )
  assert.equal(deletes[0], 'DELETE FROM order_selections')
  assert.ok(deletes[1].includes('plan_id IN (SELECT id FROM order_plans)'), '设备按 order_plans 子查询删')
  assert.ok(deletes.at(-1)!.includes("role = 'customer'"), '客户账号只删 role=customer，最后删')
  assert.ok(db.calls.includes('begin') && db.calls.includes('commit'))
  assert.ok(db.calls.lastIndexOf('commit') > db.calls.indexOf('begin'))

  // 剩余关键计数：orders=0、customers=0、packages 不变
  const keep = Object.fromEntries(result.keep.map((k) => [k.key, k.count]))
  assert.equal(keep.orders, 0)
  assert.equal(keep.customers, 0)
  assert.equal(keep.packages, 4)
  assert.ok(KEEP_COUNTS.some((k) => k.key === 'packages'))
  assert.ok(lines.some((l) => l.includes('已提交')))
})

test('中途失败整体回滚：不提交、抛错', async () => {
  const db = new FakeDb()
  db.failOn = 'DELETE FROM order_plans'
  const { log } = logs()
  await assert.rejects(() => runReset(db, { yes: true, log }), /boom/)
  assert.ok(db.calls.includes('rollback'), '应回滚')
  assert.ok(!db.calls.includes('commit'), '失败时不能提交')
})

test('关键计数未归零时回滚并报错', async () => {
  const db = new FakeDb()
  // 让 orders 的 COUNT 始终返回非 0（模拟外键/顺序漏删）
  db.query = async <T,>(sql: string): Promise<T[]> => {
    db.calls.push(`query ${sql}`)
    if (sql.includes('SUM(size)')) return [{ n: 1, bytes: 0 }] as T[]
    if (sql.includes('FROM orders')) return [{ n: 1 }] as T[]
    return [{ n: 0 }] as T[]
  }
  const { log } = logs()
  await assert.rejects(() => runReset(db, { yes: true, log }), /仍为 1/)
  assert.ok(db.calls.includes('rollback'))
})

test('参数解析：默认 dry-run，--yes/-y 才真删，未知参数拒绝', () => {
  assert.deepEqual(parseArgs([]), { yes: false, help: false, unknown: [] })
  assert.equal(parseArgs(['--yes']).yes, true)
  assert.equal(parseArgs(['-y']).yes, true)
  assert.equal(parseArgs(['--help']).help, true)
  assert.deepEqual(parseArgs(['--force']).unknown, ['--force'])
})
