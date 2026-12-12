import mysql, { type Pool, type PoolConnection, type ResultSetHeader } from 'mysql2/promise'
import { config } from './config'

/**
 * 数据库访问层。
 *
 * 只暴露 query / one / exec / tx 四个入口，业务代码里不出现连接管理。
 * SQL 全部手写（不引 ORM）—— 对学习者来说，看懂 SQL 比看懂 ORM 链式调用重要。
 */
export const pool: Pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  waitForConnections: true,
  connectionLimit: config.db.connectionLimit,
  timezone: '+08:00',
  dateStrings: true, // DATE/DATETIME 直接给字符串，避免时区来回转换
  charset: 'utf8mb4',
  multipleStatements: false,
})

/**
 * 查询多行。
 *
 * 泛型不约束成 mysql2 的 RowDataPacket：那样业务代码每写一个行类型都要
 * 继承一次 RowDataPacket，还要和其实不存在的 constructor.name 匹配。
 * 这里统一在边界做一次断言，业务层拿到的就是干净的普通对象类型。
 */
export async function query<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const [rows] = await pool.query(sql, params)
  return rows as unknown as T[]
}

export async function one<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await query<T>(sql, params)
  return rows[0] ?? null
}

export async function exec(sql: string, params: unknown[] = []): Promise<ResultSetHeader> {
  const [result] = await pool.query<ResultSetHeader>(sql, params)
  return result
}

/** 事务：回调里的 c 用完自动 commit / 出错 rollback */
export async function tx<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection()
  try {
    await conn.beginTransaction()
    const result = await fn(conn)
    await conn.commit()
    return result
  } catch (e) {
    await conn.rollback()
    throw e
  } finally {
    conn.release()
  }
}

/** 事务内查询的小工具，避免每次都写 conn.query<T[]> 的泛型 */
export async function txQuery<T = Record<string, unknown>>(
  conn: PoolConnection,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const [rows] = await conn.query(sql, params)
  return rows as unknown as T[]
}

/** 事务内写操作：拿 ResultSetHeader 判断 affectedRows（乐观锁状态更新用） */
export async function txExec(
  conn: PoolConnection,
  sql: string,
  params: unknown[] = [],
): Promise<ResultSetHeader> {
  const [result] = await conn.query<ResultSetHeader>(sql, params)
  return result
}

/** 下划线 → 小驼峰，用于把整行直接转成 API 形状 */
export function camelize<T extends Record<string, unknown>>(row: T): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    out[k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())] = v
  }
  return out
}

/** 数字型字段 mysql2 会返回 number，DECIMAL 返回 string，这里统一成 number */
export function asNumber(v: unknown): number {
  if (typeof v === 'number') return v
  if (typeof v === 'string') return Number(v) || 0
  return 0
}

/** TINYINT(1) → boolean */
export function asBool(v: unknown): boolean {
  return v === 1 || v === true || v === '1'
}

/** JSON 列可能是 string（老版本）或已解析对象 */
export function asJson<T>(v: unknown, fallback: T): T {
  if (v === null || v === undefined) return fallback
  if (typeof v === 'string') {
    try {
      return JSON.parse(v) as T
    } catch {
      return fallback
    }
  }
  return v as T
}
