/**
 * 创建数据库（如果不存在）。
 * 用法：npm run db:create
 *
 * 为什么单独一个脚本：CREATE DATABASE 不能用连接池里那个已指定库的连接，
 * 而且学习者第一次跑项目最常卡在"库还没建"。
 */
import mysql from 'mysql2/promise'
import { config } from '../src/config'

async function main(): Promise<void> {
  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    multipleStatements: true,
  })
  await conn.query(
    `CREATE DATABASE IF NOT EXISTS \`${config.db.database}\`
       DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`,
  )
  console.log(`[db] 数据库 ${config.db.database} 已就绪`)
  await conn.end()
}

main().catch((e: Error) => {
  console.error('[db] 创建数据库失败：', e.message)
  console.error('     检查 MySQL 是否启动、DB_USER/DB_PASSWORD 是否正确')
  process.exit(1)
})
