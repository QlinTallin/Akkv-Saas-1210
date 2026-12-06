import { z } from 'zod'

/**
 * 拍摄计划里的设备清单（Windows 桌面出计划 → 手机端确认装包）。
 *
 * 2026-12-06 真机问题：桌面已经按新契约"只发 items"（后端自己找/建 studio_plan），
 * 后端仍旧要求 planId，于是保存报 `planId: Required`。这里把 schema 从路由里
 * 提出来，planId 变成可选：给了就校验归属，没给就按订单兜底建 studio_plan。
 */
export const PLAN_EQ_BODY = z.object({
  /** 老客户端仍会传；新客户端不传 → 后端自己找/建 studio_plan */
  planId: z.string().trim().length(26).optional(),
  items: z
    .array(
      z.object({
        /** 台账里的设备 */
        equipmentId: z.string().trim().length(26).optional(),
        /** 摄影自定义的一件（没进台账），与 equipmentId 二选一 */
        customLabel: z.string().trim().max(64).optional(),
        role: z.enum(['must', 'optional', 'spare']).default('must'),
        /** 携带件数（同一型号带多件），默认 1 */
        qty: z.coerce.number().optional(),
      }),
    )
    .max(40),
})

export type PlanEquipmentBody = z.infer<typeof PLAN_EQ_BODY>

/** 自动创建的 studio_plan 用这个 kind（order_plans 上 (order_id,kind) 唯一） */
export const STUDIO_PLAN_KIND = 'studio_plan' as const

/** 设备件数：1–99，越界夹到边界；非法值按 1（前端步进器已有边界，这里兜底） */
export function clampQty(v: unknown): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return 1
  return Math.min(99, Math.max(1, Math.trunc(n)))
}
