/**
 * 一键清空测试数据（发布前动作）。
 *
 *   npm run data:reset            默认 dry-run：只打印每张表将删除多少行，不删任何东西
 *   npm run data:reset -- --yes   真正删除（事务包裹，任何一步失败整体回滚）
 *
 * 删除范围（按外键顺序，先子后父）：
 *   order_selections → plan_equipment（经 order_plans 关联）→ order_files → order_messages
 *   → order_plans → payments → order_logs → orders → user_coupons → coupon_codes
 *   → feedback → uploads（只删表记录，不删磁盘文件）→ users 中 role='customer' 的客户
 *
 * 明确保留：users 里的 admin/photographer、packages、photos、comic_cons、equipment、
 *   settings、texts、schedule_*、partners、notices、platform_users（及 tenants 等其它配置表）。
 *
 * 注意：
 *   - uploads 记录删除后，磁盘上的文件仍在；storage 配额统计（SUM(size)）会归零，
 *     因为配额是按 uploads.size 汇总的。需要回收磁盘请另行清 data/uploads。
 *   - coupons（优惠券模板）不在删除范围；只删 user_coupons（领取记录）与 coupon_codes（券码）。
 */
import mysql from 'mysql2/promise'
import { config } from '../src/config'

/** 只依赖这两个方法，便于 tests/reset.test.ts 用假库验证 dry-run 不写数据 */
export interface ResetDb {
  query<T = Record<string, unknown>>(sql: string): Promise<T[]>
  exec(sql: string): Promise<number>
  transaction<T>(fn: (db: ResetDb) => Promise<T>): Promise<T>
}

export interface ResetStep {
  key: string
  label: string
  countSql: string
  deleteSql: string
  note?: string
}

/** 按外键顺序排列：先删引用方，再删被引用方 */
export const RESET_STEPS: ResetStep[] = [
  {
    key: 'order_selections',
    label: '客户选片',
    countSql: 'SELECT COUNT(*) AS n FROM order_selections',
    deleteSql: 'DELETE FROM order_selections',
    note: 'orders 的子表，最后随订单级联也可以，这里先显式删',
  },
  {
    key: 'plan_equipment',
    label: '拍摄计划设备',
    countSql:
      'SELECT COUNT(*) AS n FROM plan_equipment WHERE plan_id IN (SELECT id FROM order_plans)',
    deleteSql: 'DELETE FROM plan_equipment WHERE plan_id IN (SELECT id FROM order_plans)',
    note: '经 order_plans 关联到订单，不能直接 DELETE 全表以免误伤非订单计划',
  },
  {
    key: 'order_files',
    label: '订单文件',
    countSql: 'SELECT COUNT(*) AS n FROM order_files',
    deleteSql: 'DELETE FROM order_files',
  },
  {
    key: 'order_messages',
    label: '订单消息',
    countSql: 'SELECT COUNT(*) AS n FROM order_messages',
    deleteSql: 'DELETE FROM order_messages',
  },
  {
    key: 'order_plans',
    label: '拍摄计划',
    countSql: 'SELECT COUNT(*) AS n FROM order_plans',
    deleteSql: 'DELETE FROM order_plans',
  },
  {
    key: 'payments',
    label: '支付记录',
    countSql: 'SELECT COUNT(*) AS n FROM payments',
    deleteSql: 'DELETE FROM payments',
  },
  {
    key: 'order_logs',
    label: '订单日志',
    countSql: 'SELECT COUNT(*) AS n FROM order_logs',
    deleteSql: 'DELETE FROM order_logs',
  },
  {
    key: 'orders',
    label: '订单',
    countSql: 'SELECT COUNT(*) AS n FROM orders',
    deleteSql: 'DELETE FROM orders',
  },
  {
    key: 'user_coupons',
    label: '客户领券',
    countSql: 'SELECT COUNT(*) AS n FROM user_coupons',
    deleteSql: 'DELETE FROM user_coupons',
  },
  {
    key: 'coupon_codes',
    label: '券码',
    countSql: 'SELECT COUNT(*) AS n FROM coupon_codes',
    deleteSql: 'DELETE FROM coupon_codes',
  },
  {
    key: 'feedback',
    label: '反馈',
    countSql: 'SELECT COUNT(*) AS n FROM feedback',
    deleteSql: 'DELETE FROM feedback',
  },
  {
    key: 'uploads',
    label: '上传记录',
    countSql: 'SELECT COUNT(*) AS n FROM uploads',
    deleteSql: 'DELETE FROM uploads',
    note: '只删表记录，不删磁盘文件；storage 配额统计会归零',
  },
  {
    key: 'customers',
    label: '客户账号',
    countSql: "SELECT COUNT(*) AS n FROM users WHERE role = 'customer'",
    deleteSql: "DELETE FROM users WHERE role = 'customer'",
    note: '只删 role=customer；admin/photographer 保留',
  },
]

/** 清空后要打印的剩余关键计数（orders/customers 必须为 0，packages 不应变化） */
export const KEEP_COUNTS: { key: string; label: string; sql: string; expectZero?: boolean }[] = [
  { key: 'orders', label: 'orders', sql: 'SELECT COUNT(*) AS n FROM orders', expectZero: true },
  {
    key: 'customers',
    label: 'customers',
    sql: "SELECT COUNT(*) AS n FROM users WHERE role = 'customer'",
    expectZero: true,
  },
  { key: 'packages', label: 'packages', sql: 'SELECT COUNT(*) AS n FROM packages' },
  { key: 'equipment', label: 'equipment', sql: 'SELECT COUNT(*) AS n FROM equipment' },
  {
    key: 'staff',
    label: 'users(admin/photographer)',
    sql: "SELECT COUNT(*) AS n FROM users WHERE role IN ('admin','photographer')",
  },
]

export interface ResetOptions {
  yes: boolean
  log: (line: string) => void
}

export interface ResetResult {
  dryRun: boolean
  steps: { key: string; count: number; deleted?: number }[]
  keep: { key: string; count: number }[]
}

async function scalar(db: ResetDb, sql: string): Promise<number> {
  const rows = await db.query<{ n: number | string }>(sql)
  const n = Number(rows[0]?.n ?? 0)
  return Number.isFinite(n) ? n : 0
}

function padding(text: string, width: number): string {
  // 中文按 2 列估算，纯显示用，不追求像素级对齐
  let w = 0
  for (const ch of text) w += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1
  return text + ' '.repeat(Math.max(0, width - w))
}

/** 读取 uploads 体量，用于提示“只删记录不删文件” */
async function uploadsSummary(db: ResetDb): Promise<{ count: number; bytes: number }> {
  const rows = await db.query<{ n: number | string; bytes: number | string }>(
    'SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM uploads',
  )
  return { count: Number(rows[0]?.n ?? 0), bytes: Number(rows[0]?.bytes ?? 0) }
}

function mb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export async function runReset(db: ResetDb, opts: ResetOptions): Promise<ResetResult> {
  const { yes, log } = opts
  const up = await uploadsSummary(db)
  const steps: ResetResult['steps'] = []

  if (!yes) {
    log('')
    log('[data:reset] DRY-RUN（默认模式，不会删除任何数据）')
    log('[data:reset] 将按以下顺序删除：')
    for (const step of RESET_STEPS) {
      const count = await scalar(db, step.countSql)
      steps.push({ key: step.key, count })
      const extra = step.key === 'uploads' ? `，占用 ${mb(up.bytes)}（只删表记录，不删磁盘文件）` : ''
      log(`  ${padding(step.key, 26)} ${String(count).padStart(6)} 行  ${step.label}${extra}`)
      if (step.note) log(`  ${' '.repeat(22)}  ↳ ${step.note}`)
    }
    const keep: ResetResult['keep'] = []
    for (const k of KEEP_COUNTS) keep.push({ key: k.key, count: await scalar(db, k.sql) })
    log('[data:reset] 保留（不会被删除）：packages / photos / comic_cons / equipment / settings / texts / schedule_* / partners / notices / platform_users / admin+photographer 用户')
    log(`[data:reset] 当前 packages=${keep.find((k) => k.key === 'packages')?.count ?? 0}，清空后应保持不变`)
    log('[data:reset] 未删除任何数据。确认无误后执行：npm run data:reset -- --yes')
    log('')
    return { dryRun: true, steps, keep }
  }

  log('')
  log(
    `[data:reset] 开始删除（事务中，任何一步失败会整体回滚）；uploads 当前 ${up.count} 行 / ${mb(up.bytes)}，只删记录不删文件`,
  )
  const result = await db.transaction(async (t) => {
    const deletedSteps: ResetResult['steps'] = []
    for (const step of RESET_STEPS) {
      const deleted = await t.exec(step.deleteSql)
      deletedSteps.push({ key: step.key, count: deleted, deleted })
      log(`  已删除 ${padding(step.key, 26)} ${String(deleted).padStart(6)} 行  ${step.label}`)
    }
    const keep: ResetResult['keep'] = []
    for (const k of KEEP_COUNTS) keep.push({ key: k.key, count: await scalar(t, k.sql) })
    // 关键计数在提交前校验：orders/customers 必须归零，否则抛错让事务回滚
    for (const k of keep) {
      const cfg = KEEP_COUNTS.find((x) => x.key === k.key)!
      if (cfg.expectZero && k.count !== 0) {
        throw new Error(`清空后 ${cfg.label} 仍为 ${k.count}，检查删除顺序或外键`)
      }
    }
    return { steps: deletedSteps, keep }
  })
  log('[data:reset] 删除完成，已提交。剩余关键计数：')
  for (const k of result.keep) {
    const cfg = KEEP_COUNTS.find((x) => x.key === k.key)!
    log(`  ${padding(cfg.label, 26)} ${String(k.count).padStart(6)}`)
  }
  log('[data:reset] 提醒：uploads 表记录已清空，但磁盘文件仍在（data/uploads 需另行清理）。')
  log('')
  return { dryRun: false, steps: result.steps, keep: result.keep }
}

export interface ParsedArgs {
  yes: boolean
  help: boolean
  unknown: string[]
}

export function parseArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = { yes: false, help: false, unknown: [] }
  for (const a of argv) {
    if (a === '--yes' || a === '-y') out.yes = true
    else if (a === '--help' || a === '-h') out.help = true
    else out.unknown.push(a)
  }
  return out
}

/** mysql2 连接包装成 ResetDb（测试不需要真实连接） */
export function mysqlDb(conn: mysql.Connection): ResetDb {
  const wrap: ResetDb = {
    async query<T>(sql: string): Promise<T[]> {
      const [rows] = await conn.query(sql)
      return rows as T[]
    },
    async exec(sql: string): Promise<number> {
      const [r] = await conn.query(sql)
      return (r as mysql.ResultSetHeader).affectedRows ?? 0
    },
    async transaction<T>(fn: (db: ResetDb) => Promise<T>): Promise<T> {
      await conn.beginTransaction()
      try {
        const out = await fn(wrap)
        await conn.commit()
        return out
      } catch (e) {
        await conn.rollback()
        throw e
      }
    },
  }
  return wrap
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log('用法：npm run data:reset [-- --yes]')
    console.log('  默认 dry-run，只打印将删除的行数；--yes 才真正删除。')
    return
  }
  if (args.unknown.length > 0) {
    console.error(`[data:reset] 未知参数：${args.unknown.join(' ')}（只支持 --yes / --help）`)
    process.exitCode = 1
    return
  }
  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    charset: 'utf8mb4',
  })
  try {
    await runReset(mysqlDb(conn), { yes: args.yes, log: (line) => console.log(line) })
  } finally {
    await conn.end()
  }
}

// tsx 按 CommonJS 运行；require.main 守卫让测试可以 import 而不执行删除
if (require.main === module) {
  main().catch((e) => {
    console.error('[data:reset] 失败，事务已回滚（未删除任何数据）：', e instanceof Error ? e.message : e)
    process.exitCode = 1
  })
}
