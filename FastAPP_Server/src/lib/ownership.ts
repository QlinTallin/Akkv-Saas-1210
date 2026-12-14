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

/** 订单归属判断用的 actor：比 Actor 多 id / phone，客户也能判 */
export interface OrderViewer extends Actor {
  id: string
  /** 客户账号绑定的手机号；补录单/老数据没有 user_id 时按手机号认领 */
  phone?: string | null
}

export interface OrderAccessRow extends OrderOwnable {
  user_id?: string | null
  contact_phone?: string | null
}

/**
 * 读订单（详情/参考资料/选图）的归属判断：
 *   - admin 不限；
 *   - photographer 只能看自己负责的单（含未绑定摄影师的账号一律拒绝）；
 *   - customer 按 user_id 判；历史补录单 user_id 可能为空/占位，再按手机号兜底。
 *
 * 手机号兜底只在 `order.user_id` 为空时生效（审计第 2 条）：订单已经绑定了别的
 * 账号时，即使 contact_phone 和当前用户相同也不放行 —— 否则历史脏数据（同一个
 * 手机号挂过多个账号）会让日志/选图/订单详情互相串号。订单 truly 无主时才认手机号。
 *
 * 写接口仍用 assertOwnOrder（403）：读接口用 404，避免通过状态码探测订单是否存在。
 */
export function canAccessOrder(viewer: OrderViewer, order: OrderAccessRow): boolean {
  if (viewer.role === 'admin') return true
  if (viewer.role === 'photographer') {
    return !!viewer.photographer && order.photographer === viewer.photographer
  }
  if (order.user_id) return order.user_id === viewer.id
  return !!viewer.phone && !!order.contact_phone && order.contact_phone === viewer.phone
}

/** 读订单接口统一走这里：越权一律 404（不区分'不存在'和'不是你的'，避免探测） */
export function assertOrderAccess(viewer: OrderViewer, order: OrderAccessRow): void {
  if (canAccessOrder(viewer, order)) return
  throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
}

/** 摄影师只能给自己排期 / 建单；店长不限 */
export function assertPhotographerScope(actor: Actor, photographer: string): void {
  if (actor.role === 'admin') return
  if (!actor.photographer || actor.photographer !== photographer) {
    throw ApiError.forbidden('只能操作自己的排期', 'NOT_YOUR_PHOTOGRAPHER')
  }
}
