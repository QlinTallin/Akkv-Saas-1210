/**
 * 权限点与默认值。
 *
 * 两层控制，别混：
 *   功能权限 = 能不能看见/点（本文件）
 *   数据范围 = 同一功能能看见哪些行（订单按 photographer 过滤，在 SQL 里做）
 */
export const PERMISSIONS = [
  'order:read',
  'order:write',
  'order:deliver',
  'schedule:write',
  'device:write',
  'coupon:write',
  'content:write',
  'finance:read',
  'staff:write',
] as const

export type Permission = (typeof PERMISSIONS)[number]

const ALL: Permission[] = [...PERMISSIONS]

/** 角色默认权限；个人 permissions 字段是在默认值上的"覆盖"，不是相加 */
export const ROLE_DEFAULTS: Record<string, Permission[]> = {
  admin: ALL,
  photographer: ['order:read', 'order:write', 'order:deliver', 'schedule:write', 'device:write', 'content:write'],
  customer: [],
}

export function normalizePerms(input: unknown, role: string): Permission[] {
  const base = ROLE_DEFAULTS[role] ?? []
  if (!Array.isArray(input)) return base
  const set = new Set<Permission>()
  for (const x of input) if (typeof x === 'string' && (PERMISSIONS as readonly string[]).includes(x)) set.add(x as Permission)
  return [...set]
}

export function labelOf(p: Permission): string {
  const map: Record<Permission, string> = {
    'order:read': '看订单',
    'order:write': '改订单状态',
    'order:deliver': '传图 / 完单 / 导出',
    'schedule:write': '改排期',
    'device:write': '改设备与出行',
    'coupon:write': '发券与核销',
    'content:write': '改小程序内容',
    'finance:read': '看营收数据',
    'staff:write': '管员工与权限',
  }
  return map[p]
}
