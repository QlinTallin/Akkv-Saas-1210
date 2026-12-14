/**
 * 迁移：按文件名顺序执行 sql/*.sql，执行过的记到 schema_migrations，不会重复执行。
 * 用法：npm run db:migrate
 *
 * 规矩（从第一天就这么做，后面才不会乱）：
 *   1. 已执行过的文件不要改内容，要改就加一个新文件
 *   2. 文件名前缀是顺序，三位数起步，留够插队空间
 *   3. 一个文件只做一件事（建表 / 加字段 / 加索引）
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import mysql from 'mysql2/promise'
import { config } from '../src/config'

const SQL_DIR = path.join(process.cwd(), 'sql')

interface Stmt {
  text: string
  /** 1-based 行号，报错时指回去 */
  line: number
}

/** 按分号切语句，但保留每句的起始行号；跳过纯注释与空语句 */
function splitStatements(sql: string): Stmt[] {
  const out: Stmt[] = []
  const lines = sql.split(/\r?\n/)
  let buf: string[] = []
  let start = 1
  let hasContent = false
  lines.forEach((raw, i) => {
    const lineNo = i + 1
    const noComment = raw.replace(/--.*$/, '')
    // 行号要指向"语句本身"，不是它上面的注释：第一条有内容的行才算起点
    if (!hasContent && noComment.trim()) {
      start = lineNo
      hasContent = true
    }
    buf.push(noComment)
    if (noComment.trimEnd().endsWith(';')) {
      const text = buf.join('\n').trim()
      const bare = text.replace(/^\s*(--.*\n|\/\*[\s\S]*?\*\/\s*)*/g, '').trim()
      if (bare && bare !== ';') out.push({ text, line: start })
      buf = []
      hasContent = false
    }
  })
  const tail = buf.join('\n').trim()
  if (tail.replace(/--.*$/gm, '').trim()) out.push({ text: tail, line: start })
  return out
}


/**
 * 补字段：MySQL 8 没有 ADD COLUMN IF NOT EXISTS，而 PREPARE 不支持 DO，
 * 所以"加字段"放在这里用 information_schema 判断后逐条执行，比写进 SQL 文件可靠。
 * 只加不删，不改类型 —— 要改就写新迁移。
 */
async function tableExists(conn: mysql.Connection, table: string): Promise<boolean> {
  const [rows] = await conn.query(
    'SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [table],
  )
  return Number((rows as Array<{ n: number }>)[0]?.n ?? 0) > 0
}

async function ensureColumns(conn: mysql.Connection, table: string, columns: Array<[string, string]>): Promise<void> {
  // 全新库：表还没建，先跳过；等建表迁移跑完由第二遍补字段收尾（不然 ALTER 不存在的表直接失败）
  if (!(await tableExists(conn, table))) return
  for (const [name, def] of columns) {
    const [rows] = await conn.query(
      'SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
      [table, name],
    )
    const n = Number((rows as Array<{ n: number }>)[0]?.n ?? 0)
    if (n === 0) {
      await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${name}\` ${def}`)
      console.log(`[schema] 补字段 ${table}.${name}`)
    }
  }
}

/**
 * 补字段序列：可重复执行。
 * 之前是"在所有 SQL 之前只跑一次"，全新库上会先给不存在的表 ALTER 直接失败；
 * 现在：表不存在就跳过，建表迁移跑完后再调一次，把新表的字段补齐。
 */
async function patchColumns(conn: mysql.Connection): Promise<void> {
  // 先补字段，再跑 SQL：SQL 文件里只放建表/索引（ADD COLUMN IF NOT EXISTS 在 MySQL 8 不存在）
  await ensureColumns(conn, 'users', [
    ['permissions', 'JSON NULL'],
    ['disabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
    ['title', 'VARCHAR(32) NULL'],
    ['last_login_at', 'DATETIME(3) NULL'],
    // 收件邮箱：摄影师绑定自己的邮箱，新订单通知发到这里（见 src/lib/mail.ts）
    ['email', 'VARCHAR(160) NULL'],
    // 登录密码哈希（scrypt$salt$hash）。NULL = 还没设置过密码，只能用短信验证码登录；
    // 「我的 → 设置登录密码」第一次设置，之后改密码要带原密码（见 src/routes/me.ts）。
    ['password_hash', 'VARCHAR(100) NULL'],
  ])
  // 到场打卡时间（安卓端「我已到场」→ 正计时 → 通知客户）
  await ensureColumns(conn, 'orders', [['started_at', 'DATETIME(3) NULL']])
  // 结束拍摄时间：安卓端现场「结束拍摄」，shootMinutes = 结束 - 打卡（不含路程）
  await ensureColumns(conn, 'orders', [['shoot_ended_at', 'DATETIME(3) NULL']])
  // 交期承诺 + 双向确认：两个截止日、商家确认时刻、客户确认时刻、客户申请改期时刻
  // deadlineState 不落库（派生值），所以这里只加"事实"列。
  await ensureColumns(conn, 'orders', [
    ['select_deadline', 'DATE NULL'],
    ['deliver_deadline', 'DATE NULL'],
    ['promised_at', 'DATETIME(3) NULL'],
    ['accepted_at', 'DATETIME(3) NULL'],
    ['promise_change_at', 'DATETIME(3) NULL'],
  ])
  // 套系可单独覆盖交期天数：NULL = 跟随工作室默认（settings.policies.slaSelectDays / slaDeliverDays）
  await ensureColumns(conn, 'packages', [
    ['sla_select_days', 'INT NULL'],
    ['sla_deliver_days', 'INT NULL'],
  ])
  // 排期模板带地点（如"国家会展中心"）；套用模板时写进当天 schedule_days.location
  await ensureColumns(conn, 'schedule_templates', [['location', 'VARCHAR(120) NULL']])
  // 设备件数：同一型号可能带多件（“我有四个 AD200Pro，每次出门可能不止带一个”）。
  // 老数据一律补 1；接口层再按 1–99 夹取，这里只负责落列。
  await ensureColumns(conn, 'plan_equipment', [['qty', 'INT NOT NULL DEFAULT 1 COMMENT \'携带件数（1-99）\'']])
  // 验证码锁定时间（审计第三轮第 1 条）：连续输错 5 次锁 10 分钟，NULL = 未锁。
  // 之前只有 attempts 计数，超过 5 次也只是拒这一次，换个号码/重发就能继续试。
  await ensureColumns(conn, 'phone_codes', [['locked_until', 'DATETIME(3) NULL']])

}

async function main(): Promise<void> {
  const files = readdirSync(SQL_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()

  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    multipleStatements: true,
    charset: 'utf8mb4',
  })

  await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(128) NOT NULL PRIMARY KEY,
    applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`)

  // 先补字段（已有表先补），SQL 跑完再补一遍（全新库刚建出来的表）
  await patchColumns(conn)

  const [doneRows] = await conn.query<mysql.RowDataPacket[]>('SELECT version FROM schema_migrations')
  const done = new Set(doneRows.map((r) => String(r.version)))

  for (const file of files) {
    if (done.has(file)) {
      console.log(`[migrate] 跳过 ${file}（已执行）`)
      continue
    }
    const sql = readFileSync(path.join(SQL_DIR, file), 'utf8')
    process.stdout.write(`[migrate] 执行 ${file} … `)
    try {
      await conn.query(sql)
      await conn.query('INSERT INTO schema_migrations (version) VALUES (?)', [file])
      // 每建完一批表就补一次字段：像 020 这种迁移会用到 users.permissions（由补字段加的），
      // 只在整个循环结束后补，全新库跑到 020 就会因没有该列而失败。
      await patchColumns(conn)
      console.log('完成')
    } catch (e) {
      console.log('失败')
      console.error(`\n[migrate] ${file} 执行出错：${(e as Error).message}`)
      // 整文件执行时 MySQL 只说"某条错了"，不说哪条。这里逐条重放一遍定位，
      // 报出"第几行、以什么开头"——否则像 016 那种 error 168 只能瞎猜。
      if (!/PROCEDURE|TRIGGER/i.test(sql)) {
        const stmts = splitStatements(sql)
        for (const st of stmts) {
          try {
            await conn.query(st.text)
          } catch (inner) {
            console.error(
              `[migrate] 定位到第 ${st.line} 行附近：\n  ${st.text.replace(/\s+/g, ' ').slice(0, 160)}`,
            )
            break
          }
        }
      }
      await conn.end()
      process.exit(1)
    }
  }

  // 全新库建表完成后再补一次字段（第一遍时这些表还不存在）
  await patchColumns(conn)

  const [tables] = await conn.query<mysql.RowDataPacket[]>('SHOW TABLES')
  console.log(`\n[migrate] 当前共 ${tables.length} 张表`)
  await conn.end()
}

main().catch((e: Error) => {
  console.error('[migrate] 失败：', e.message)
  process.exit(1)
})
