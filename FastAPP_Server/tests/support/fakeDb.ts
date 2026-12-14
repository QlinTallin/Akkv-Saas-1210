/**
 * 路由级集成测试用的「假数据库」。
 *
 * 本机没有 MySQL（`npm test` 一直是纯单测），但审计第三轮的第 1/3/5 条
 * 要验证的是**路由真实行为**（验证码状态机、permGuard 放行/拒绝、完单事务回滚），
 * 只有把路由跑起来才算数。
 *
 * 做法：在 require 缓存里把 `src/db` 的导出换成假实现，之后 require 的路由模块
 * （`src/routes/auth`、`src/routes/admin`……）在调用时拿到的就是假 db。
 * `src/db` 的每个导出都是允许属性赋值的普通导出（getter 只读，所以用整对象替换缓存）。
 *
 * 事务语义也模拟：`tx()` 进事务前对 state 做深拷贝快照，回调抛错就整体还原并统计
 * rolledBack —— 完单「日志写失败 → 状态回滚」的测试就靠它证明回滚合同。
 */

type Row = Record<string, unknown>
type Handler = { match: RegExp; run: (sql: string, params: unknown[]) => unknown }

export interface FakeDb {
  /** 假库的全部数据；SQL 处理器直接读写它 */
  state: Record<string, any>
  /** 注册一条 SQL 处理器（按声明顺序取第一个命中） */
  on(match: RegExp, run: (sql: string, params: unknown[]) => unknown): void
  /** 清掉已注册的处理器，state 保留 */
  resetHandlers(): void
  txCounts: { committed: number; rolledBack: number }
}

export function installFakeDb(initial: Record<string, any>): FakeDb {
  const real = require('../../src/db') as Record<string, unknown>
  const state = structuredClone(initial) as Record<string, any>
  const handlers: Handler[] = []
  const txCounts = { committed: 0, rolledBack: 0 }

  const snapshot = (): Record<string, any> => structuredClone(state)
  const restore = (snap: Record<string, any>): void => {
    for (const k of Object.keys(state)) delete state[k]
    Object.assign(state, snap)
  }

  const dispatch = (sql: string, params: unknown[] = []): unknown => {
    for (const h of handlers) {
      if (h.match.test(sql)) return h.run(sql, params)
    }
    if (/^\s*select/i.test(sql)) return []
    return { affectedRows: 1, insertId: 0, changedRows: 0 }
  }

  const conn = {
    query: async (sql: string, params?: unknown[]) => [dispatch(sql, params), []],
    beginTransaction: async () => undefined,
    commit: async () => undefined,
    rollback: async () => undefined,
    release: () => undefined,
  }

  const fake: Record<string, any> = { ...real }
  fake.query = async (sql: string, params: unknown[] = []) => dispatch(sql, params)
  fake.one = async (sql: string, params: unknown[] = []) => {
    const r = dispatch(sql, params)
    return Array.isArray(r) ? (r[0] ?? null) : r
  }
  fake.exec = async (sql: string, params: unknown[] = []) => {
    const r = dispatch(sql, params)
    return Array.isArray(r) ? { affectedRows: r.length, insertId: 0, changedRows: 0 } : r
  }
  fake.txQuery = async (c: typeof conn, sql: string, params: unknown[] = []) => {
    const [rows] = (await c.query(sql, params)) as [Row[], unknown]
    return rows
  }
  fake.txExec = async (c: typeof conn, sql: string, params: unknown[] = []) => {
    const [r] = (await c.query(sql, params)) as [unknown, unknown]
    return r
  }
  fake.tx = async <T>(fn: (c: typeof conn) => Promise<T>): Promise<T> => {
    const snap = snapshot()
    try {
      const out = await fn(conn)
      txCounts.committed += 1
      return out
    } catch (e) {
      restore(snap)
      txCounts.rolledBack += 1
      throw e
    }
  }

  const resolved = require.resolve('../../src/db')
  require.cache[resolved]!.exports = fake

  return {
    state,
    on: (match: RegExp, run: (sql: string, params: unknown[]) => unknown) => {
      handlers.push({ match, run })
    },
    resetHandlers: () => {
      handlers.length = 0
    },
    txCounts,
  }
}
