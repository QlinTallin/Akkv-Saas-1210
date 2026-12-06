/**
 * 工作室「客户约定」里的业务规则 —— 存在 settings.policies 里的几个键。
 *
 *   locationLockDays   客户开拍前 N 天内不能再改拍摄地点；0 = 不额外限制（默认 5，范围 0–60）
 *   downloadExpireDays 交付后客户可下载的时长，单位天（默认 7，范围 7–730）
 *   slaSelectDays      交期承诺：选图截止 = 拍摄日 + N 天（默认 5，范围 1–90）
 *   slaDeliverDays     交期承诺：交付截止 = 拍摄日 + N 天（默认 15，范围 1–180）
 *
 * 交期两条的实际取值优先级：套系上单独配了就用套系，没配才用这里的工作室默认。
 *
 * 为什么放这里：数据库里 policies 是自由 map（Record<string,string>），不加表不加列；
 * 读取侧统一用 readPolicies() 归一化，`GET /api/site`、商家端、小程序都不用各自兜底。
 * 写入侧的严格校验在 admin.ts 的 PUT /admin/settings，用 toPolicyInt()。
 */

export const POLICY_DEFAULTS = {
  locationLockDays: 5,
  downloadExpireDays: 7,
  slaSelectDays: 5,
  slaDeliverDays: 15,
} as const

export const POLICY_LIMITS = {
  locationLockDays: { min: 0, max: 60 },
  downloadExpireDays: { min: 7, max: 730 },
  slaSelectDays: { min: 1, max: 90 },
  slaDeliverDays: { min: 1, max: 180 },
} as const

export const POLICY_LABELS = {
  locationLockDays: '改地点锁定期',
  downloadExpireDays: '取件保存期',
  slaSelectDays: '选图默认天数',
  slaDeliverDays: '交付默认天数',
} as const

export type PolicyKey = keyof typeof POLICY_DEFAULTS

export const POLICY_KEYS = Object.keys(POLICY_DEFAULTS) as PolicyKey[]

/** 归一化后的 policies：几条规则一定是数字，其余键原样保留 */
export type ReadPolicies = {
  locationLockDays: number
  downloadExpireDays: number
  slaSelectDays: number
  slaDeliverDays: number
  [key: string]: unknown
}

/**
 * 严格解析成整数：只认 number 整数或纯数字字符串，别的（小数、空串、true、null）返回 null。
 * 写入校验用这个，不做任何兜底 —— 非法就必须 400。
 */
export function toPolicyInt(v: unknown): number | null {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null
  if (typeof v !== 'string') return null
  const text = v.trim()
  if (!/^-?\d+$/.test(text)) return null
  const n = Number(text)
  return Number.isSafeInteger(n) ? n : null
}

/** settings.policies 可能直接是对象，也可能是一段 JSON 字符串（老数据/直接改库） */
function asRecord(raw: unknown): Record<string, unknown> {
  let value = raw
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return {}
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return {}
}

/**
 * 读 policies：缺省补默认值，字符串数字转数字，越界按边界收敛（不抛错，坏数据不能把首页打挂）。
 *
 * 收敛而不是回退默认：库里已经被写成 99 时，用户意图明显是「尽量长」，给 60 比给 5 更接近本意；
 * 而写入侧会直接 400，正常流程不会产生越界值。
 */
export function readPolicies(raw: unknown): ReadPolicies {
  const src = asRecord(raw)
  const out: ReadPolicies = {
    ...src,
    locationLockDays: POLICY_DEFAULTS.locationLockDays,
    downloadExpireDays: POLICY_DEFAULTS.downloadExpireDays,
    slaSelectDays: POLICY_DEFAULTS.slaSelectDays,
    slaDeliverDays: POLICY_DEFAULTS.slaDeliverDays,
  }
  for (const key of POLICY_KEYS) {
    const n = toPolicyInt(src[key])
    if (n === null) continue
    const { min, max } = POLICY_LIMITS[key]
    out[key] = Math.min(max, Math.max(min, n))
  }
  return out
}
