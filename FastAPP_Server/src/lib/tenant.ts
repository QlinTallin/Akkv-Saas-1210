import { config } from '../config'

/**
 * 多租户上下文（见 sql/003_tenancy.sql、sql/026_*）。
 *
 * 目前部署只有一个租户（t-default），所有租户表的 tenant_id 默认值就是它；
 * 这里集中读配置，避免每个路由各自从 process.env 取值。
 * 业务 SQL 里带 `tenant_id = ?` 时参数统一用 tenantId()，单租户部署行为不变，
 * 多租户上线后同一套代码即可隔离。
 */
export function tenantId(): string {
  return config.tenantId
}

/** 给 WHERE 条件拼租户过滤，带表别名（如 `o.`），返回需要配套的参数 */
export function tenantWhere(alias = ''): { sql: string; param: string } {
  const prefix = alias ? `${alias}.` : ''
  return { sql: `${prefix}tenant_id = ?`, param: tenantId() }
}

/** 在已有 WHERE 片段后面追加租户条件（自动补 AND）；where 为空时直接生成 WHERE */
export function withTenant(where: string, alias = ''): { sql: string; param: string } {
  const tenant = tenantWhere(alias)
  const trimmed = where.trim()
  if (!trimmed) return { sql: `WHERE ${tenant.sql}`, param: tenant.param }
  return { sql: `${trimmed} AND ${tenant.sql}`, param: tenant.param }
}
