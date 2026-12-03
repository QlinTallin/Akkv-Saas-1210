/**
 * 配额：服务端强制，前端只负责显示。
 *
 * 三条原则（写在这里，免得以后有人"顺手"把判断挪到前端）：
 *   1. 判断发生在"写"的那一行之前：超了就 403，别先写进去再回滚。
 *   2. 口径从库里现数，不读前端传来的数字。计数缓存（usage_counters）只给后台看趋势，
 *      不参与判断 —— 缓存一旦成为判断依据，就会出现"删了照片额度没退还"的扯皮。
 *   3. 超限的默认行为是"不许新增"，不是"整站锁死"：已存在的客户、订单、照片照常可看可导出。
 *
 * 关于 tenant：单租户阶段所有数据都属于 config.tenantId（t-default）。
 * 以后多租户，把这里的 tenantId 换成"当前登录用户所属租户"即可，SQL 不用改。
 */
import { exec, one, query } from '../db'
import { config } from '../config'
import { ApiError } from '../http'
import { describeLimit, limitsOf, UNLIMITED, type PlanId, type PlanLimits } from './plans'

export type Metric = keyof PlanLimits

const GB = 1024 * 1024 * 1024

interface TenantRow {
  id: string
  name: string
  status: 'active' | 'suspended'
  plan: string
  limits: unknown
  trial_ends_at: string | null
}

export interface TenantQuota {
  id: string
  name: string
  status: TenantRow['status']
  plan: PlanId
  limits: PlanLimits
  trialEndsAt: string | null
  /** 试用已过期：额度按 free 算 */
  expired: boolean
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10)
}

export async function getTenant(tenantId = config.tenantId): Promise<TenantQuota> {
  // 版本与额度在 tenant_plans（016 从 tenants 拆出来的），租户身份还在 tenants。
  // LEFT JOIN 保证"还没建版本记录"的租户也能用，plan 回落 free。
  const row = await one<TenantRow>(
    `SELECT t.id, t.name, t.status,
            COALESCE(p.plan, 'free') AS plan,
            p.limits, p.trial_ends_at
       FROM tenants t
       LEFT JOIN tenant_plans p ON p.tenant_id = t.id
      WHERE t.id = ? LIMIT 1`,
    [tenantId],
  )
  if (!row) throw ApiError.notFound(`租户不存在：${tenantId}`, 'TENANT_NOT_FOUND')

  const trialEndsAt = row.trial_ends_at ?? null
  const expired = Boolean(trialEndsAt && trialEndsAt < todayStr())
  const plan = (expired ? 'free' : row.plan) as PlanId

  return {
    id: row.id,
    name: row.name,
    status: row.status,
    plan,
    limits: limitsOf(plan, row.limits),
    trialEndsAt,
    expired,
  }
}

/** 现数当前用量（整数：客户数 / 例图数 / 员工数；存储为 GB，保留两位小数） */
export async function usedOf(tenantId: string, metric: Metric): Promise<number> {
  switch (metric) {
    case 'customers': {
      const r = await one<{ n: number }>(
        `SELECT COUNT(DISTINCT phone) AS n FROM users
          WHERE role = 'customer' AND phone IS NOT NULL AND phone <> ''`,
      )
      return Number(r?.n ?? 0)
    }
    case 'photos': {
      const r = await one<{ n: number }>('SELECT COUNT(*) AS n FROM photos')
      return Number(r?.n ?? 0)
    }
    case 'staff': {
      const r = await one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM users WHERE role IN ('admin','photographer')`,
      )
      return Number(r?.n ?? 0)
    }
    case 'storageGb': {
      const r = await one<{ b: number | string }>('SELECT COALESCE(SUM(size),0) AS b FROM uploads')
      return Math.round((Number(r?.b ?? 0) / GB) * 100) / 100
    }
    default:
      return 0
  }
}

/**
 * 写之前调用：超了直接抛 403。
 * add 按指标单位给（客户 1 位、例图 1 张、存储按 GB 的小数）。
 */
export async function assertQuota(metric: Metric, add = 1, tenantId = config.tenantId): Promise<void> {
  const tenant = await getTenant(tenantId)
  if (tenant.status === 'suspended') {
    throw ApiError.forbidden('这套系统已被暂停，请联系服务方', 'TENANT_SUSPENDED')
  }

  const limit = tenant.limits[metric]
  if (limit === UNLIMITED) return

  const used = await usedOf(tenantId, metric)
  if (used + add <= limit) return

  throw ApiError.forbidden(
    `${tenant.plan === 'free' && tenant.expired ? '试用已到期，' : ''}` +
      `已用 ${used}，上限 ${describeLimit(metric, limit)}。` +
      `升级版本或清理不再使用的数据后可继续新增（已有数据照常可看可导出）。`,
    'QUOTA_EXCEEDED',
  )
}

/**
 * 把当前用量写进计数表（给平台后台看趋势，不参与判断）。
 * 幂等：同一 (tenant, metric, period) 直接覆盖。
 */
export async function refreshCounters(tenantId = config.tenantId): Promise<Record<Metric, number>> {
  const metrics: Metric[] = ['customers', 'photos', 'staff', 'storageGb']
  const out = {} as Record<Metric, number>
  for (const m of metrics) {
    const v = await usedOf(tenantId, m)
    out[m] = v
    await exec(
      `INSERT INTO usage_counters (tenant_id, metric, period, value) VALUES (?, ?, '-', ?)
       ON DUPLICATE KEY UPDATE value = VALUES(value)`,
      [tenantId, m, Math.round(v)],
    )
  }
  return out
}

export interface QuotaReport {
  tenant: TenantQuota
  usage: { metric: Metric; used: number; limit: number; left: number | null; percent: number | null }[]
}

export async function quotaReport(tenantId = config.tenantId): Promise<QuotaReport> {
  const tenant = await getTenant(tenantId)
  const metrics: Metric[] = ['customers', 'photos', 'staff', 'storageGb']
  const usage = []
  for (const metric of metrics) {
    const used = await usedOf(tenantId, metric)
    const limit = tenant.limits[metric]
    const unlimited = limit === UNLIMITED
    usage.push({
      metric,
      used,
      limit,
      left: unlimited ? null : Math.max(0, limit - used),
      percent: unlimited || limit <= 0 ? null : Math.min(999, Math.round((used / limit) * 100)),
    })
  }
  return { tenant, usage }
}

/** 平台后台用：一次拿到所有租户的套餐与用量（租户数不多，直接循环） */
export async function allTenants(): Promise<{ tenant: TenantQuota; usage: Record<Metric, number> }[]> {
  const rows = await query<{ id: string }>('SELECT id FROM tenants ORDER BY created_at, id')
  const out: { tenant: TenantQuota; usage: Record<Metric, number> }[] = []
  for (const r of rows) {
    const tenant = await getTenant(r.id)
    const usage = {} as Record<Metric, number>
    for (const m of ['customers', 'photos', 'staff', 'storageGb'] as Metric[]) {
      usage[m] = await usedOf(r.id, m)
    }
    out.push({ tenant, usage })
  }
  return out
}
