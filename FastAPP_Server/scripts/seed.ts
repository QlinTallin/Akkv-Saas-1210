/**
 * 重新灌初始数据（幂等，随时可跑）。
 * 用法：npm run db:seed
 */
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import mysql from 'mysql2/promise'
import { config } from '../src/config'

const SQL_DIR = path.join(process.cwd(), 'sql')

async function main(): Promise<void> {
  const files = readdirSync(SQL_DIR)
    .filter((f) => f.endsWith('.sql') && /seed/i.test(f))
    .sort()

  if (!files.length) {
    console.log('[seed] sql/ 下没有 *seed*.sql，跳过')
    return
  }

  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    multipleStatements: true,
    charset: 'utf8mb4',
  })

  for (const file of files) {
    const sql = readFileSync(path.join(SQL_DIR, file), 'utf8')
    process.stdout.write(`[seed] ${file} … `)
    await conn.query(sql)
    console.log('完成')
  }

  const [rows] = await conn.query<mysql.RowDataPacket[]>(
    'SELECT (SELECT COUNT(*) FROM packages) AS packages, (SELECT COUNT(*) FROM photos) AS photos, (SELECT COUNT(*) FROM partners) AS partners',
  )
  console.log('[seed] 现状：', rows[0])
  await conn.end()
}

main().catch((e: Error) => {
  console.error('[seed] 失败：', e.message)
  process.exit(1)
})
