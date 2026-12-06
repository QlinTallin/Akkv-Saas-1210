import { assertTransition, type OrderStatus } from './order-status'

/**
 * 交付流程里"不该再让商家多点一下"的两条规则（纯函数，方便单测）。
 *
 * 2026-12-06 真机问题：
 *   1. 拷贝完成 → 直接进「客户选图」，不要商家再点「开放选图」；
 *   2. 客户选完片 → 直接进「试修待确认」，不要商家再点「通知」。
 *
 * 用户的理由是："否则很有可能用户会错误的上传为成品图" —— 状态停在中间态，
 * 商家会把试修图当成品图传进「待选」，客户看到的就是错的那批。
 * 所以这里把"下一步状态"集中成一处，路由只负责落库 + 写日志。
 */

/** 拷贝完成后的目标状态：直接打开客户选片入口（同时写 select_opened_at）。 */
export const COPY_DONE_NEXT_STATUS: OrderStatus = 'selecting'

/**
 * 客户提交选图后的目标状态。
 * - 只有 selecting 阶段、且选中数 > 0 才推进（0 张 = 客户只是看了看，不该进试修）；
 * - 返回 null 表示保持原状态（路由不写状态、不写推进日志）。
 */
export function selectSubmitNextStatus(status: OrderStatus, pickedCount: number): OrderStatus | null {
  if (status !== 'selecting') return null
  if (!Number.isFinite(pickedCount) || pickedCount <= 0) return null
  return 'retouch_review'
}

/**
 * 写试修图允许的前置状态。
 * - copied / selecting：推进到 retouch_review（跳过选图、或客户还没选完时商家先传）；
 * - retouch_review：允许补传/换图（幂等，不再要求"通知"这一步）。
 */
export function canUploadRetouchFrom(status: OrderStatus): boolean {
  return status === 'copied' || status === 'selecting' || status === 'retouch_review'
}

/** 单测与路由共用：确认迁移表允许这些自动推进（表改了这里会先炸）。 */
export function assertFlowTransitions(): void {
  assertTransition('copying', COPY_DONE_NEXT_STATUS, 'merchant')
  assertTransition('selecting', 'retouch_review', 'merchant')
  assertTransition('copied', 'retouch_review', 'merchant')
}
