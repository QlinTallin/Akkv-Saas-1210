/**
 * 版本与配额预设。
 *
 * 为什么额度写在代码里、不在数据库里配：
 *   额度是产品定义（"基础版能放 300 张例图"），不是运营随手改的开关。
 *   数据库只存两件事：这个租户买的是哪个 plan、以及有没有针对它单独开的口子（tenants.limits）。
 *   要调额度就发版，改动可评审、可回滚、有 diff —— 比在后台点出来一个"某个租户 999999 张"干净得多。
 *
 * 单位：customers = 去重手机号的客户数；photos = 当前展示中的例图张数；
 *       staff = 在职员工账号数；storageGb = 上传对象总字节折算的 GB。
 * -1 表示不限。
 */

export type PlanId = 'free' | 'basic' | 'pro' | 'enterprise'

export const PLAN_IDS: PlanId[] = ['free', 'basic', 'pro', 'enterprise']

export const PLAN_LABELS: Record<PlanId, string> = {
  free: '免费版',
  basic: '基础版',
  pro: '专业版',
  enterprise: '商业版',
}

export interface PlanLimits {
  customers: number
  photos: number
  staff: number
  storageGb: number
}

export const UNLIMITED = -1

/**
 * 四档预设。数字按"一个小工作室"的真实规模给：
 *   免费版只够试：100 个客户、30 张例图、1 个人用。
 *   基础版是能开门做生意的下限：500 客户、300 例图、3 个人。
 *   专业版是主力：2000 客户、2000 例图、10 个人。
 *   商业版不设限（多店/连锁）。
 */
export const PLAN_PRESETS: Record<PlanId, PlanLimits> = {
  free: { customers: 100, photos: 30, staff: 1, storageGb: 2 },
  basic: { customers: 500, photos: 300, staff: 3, storageGb: 20 },
  pro: { customers: 2000, photos: 2000, staff: 10, storageGb: 100 },
  enterprise: { customers: UNLIMITED, photos: UNLIMITED, staff: UNLIMITED, storageGb: 500 },
}

export function isPlanId(v: unknown): v is PlanId {
  return typeof v === 'string' && (PLAN_IDS as string[]).includes(v)
}

/**
 * 生效额度 = 预设 + 该租户的覆盖。
 * 覆盖只认已知键、只认整数；不认识的键直接忽略（防止前端塞进一个拼错的键就悄悄失效）。
 */
export function limitsOf(plan: string, override: unknown): PlanLimits {
  const base: PlanLimits = { ...PLAN_PRESETS[(isPlanId(plan) ? plan : 'free') as PlanId] }
  if (override && typeof override === 'object') {
    for (const key of Object.keys(base) as (keyof PlanLimits)[]) {
      const raw = (override as Record<string, unknown>)[key]
      const n = typeof raw === 'string' ? Number(raw) : raw
      if (typeof n === 'number' && Number.isFinite(n)) base[key] = Math.trunc(n)
    }
  }
  return base
}

/** 人话版本的额度描述，给后台和错误提示用 */
export function describeLimit(metric: keyof PlanLimits, limit: number): string {
  const unit: Record<keyof PlanLimits, string> = {
    customers: '位客户',
    photos: '张例图',
    staff: '个员工账号',
    storageGb: 'GB 存储',
  }
  return limit === UNLIMITED ? `不限${unit[metric]}` : `${limit} ${unit[metric]}`
}
