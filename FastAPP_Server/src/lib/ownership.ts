import { ApiError } from '../http'

/**
 * 数据范围校验：同一功能下"能看/能改哪一行"。
 * 功能权限在 permGuard / requirePermission 里，这里只管归属，别再混着写。
 */

export interface Actor {
  role: string
  photographer: string | null
}

export interface OrderOwnable {
  photographer: string
}

/**
 * 商家只能改动自己摄影师的单（admin 不限）。
 *
 * 注意：actor.photographer 为空时以前是"直接放行"（等于不校验），
 * 现在改成拒绝 —— 摄影师账号没绑定摄影师时不应该能碰任何别人的单。
 */
export function assertOwnOrder(row: OrderOwnable, actor: Actor): void {
  if (actor.role === 'admin') return
  if (!actor.photographer || row.photographer !== actor.photographer) {
    throw ApiError.forbidden('不是你负责的订单', 'NOT_YOUR_ORDER')
  }
}

/** 摄影师只能给自己排期 / 建单；店长不限 */
export function assertPhotographerScope(actor: Actor, photographer: string): void {
  if (actor.role === 'admin') return
  if (!actor.photographer || actor.photographer !== photographer) {
    throw ApiError.forbidden('只能操作自己的排期', 'NOT_YOUR_PHOTOGRAPHER')
  }
}
