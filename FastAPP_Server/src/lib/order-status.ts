import { ApiError } from '../http'

/**
 * 订单状态机（2026-12-02 按交付流程重排）
 *
 * 待付定金 → 已付定金 → 待拷贝 → 拷贝完成 → 客户选图 → 试修待确认 → 待付尾款 → 已交付
 *
 * 与上一版的差别：
 * - 老的 waiting_retouch（待修图）拆成 copying（待拷贝）+ copied（拷贝完成），
 *   因为"照片还在卡里"和"照片已经在电脑上、可以开始修"是两件事。
 * - 新增 selecting（客户选图）：摄影调色前/后都可以开这个阶段，客户在小程序里选，
 *   期间图只给带水印的预览、禁止保存；不选也可以跳过（copied → retouch_review）。
 */
export type OrderStatus =
  | 'pending_deposit'
  | 'waiting_shoot'
  | 'copying'
  | 'copied'
  | 'selecting'
  | 'retouch_review'
  | 'pending_balance'
  | 'delivered'
  | 'cancelled'

export type Actor = 'customer' | 'merchant' | 'system'

/** 合法迁移表：只允许箭头方向，别的组合一律 409 */
const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending_deposit: ['waiting_shoot', 'cancelled'],
  waiting_shoot: ['copying', 'cancelled'],
  // 拷贝完成直接开客户选片（copy_done → selecting，2026-12-06 用户要求），
  // copied 保留给「关闭选图」/老流程回落，两条都是合法方向。
  copying: ['selecting', 'copied', 'cancelled'],
  copied: ['selecting', 'retouch_review', 'cancelled'],
  // 选图可以撤回（客户选错/想重新选），也可以直接进试修
  selecting: ['retouch_review', 'copied', 'cancelled'],
  // 客户可能没点"确认试修"就直接付尾款，所以允许直连交付；尾款条件在路由里校验
  retouch_review: ['selecting', 'pending_balance', 'delivered', 'cancelled'],
  pending_balance: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
}

/** 谁可以触发：商家不能替客户确认收图，客户也不能替商家标记拷贝完成 */
const ACTOR_OF: Record<OrderStatus, Actor[]> = {
  pending_deposit: [],
  waiting_shoot: ['merchant', 'system'], // 收定金（线下收款 or 支付回调）
  copying: ['merchant'], // 拍完，开始拷贝
  copied: ['merchant'], // 绑定文件夹，标记拷贝完成
  selecting: ['merchant'], // 开放选图
  retouch_review: ['merchant'], // 试修图已上传
  pending_balance: ['customer'], // 客户确认收图
  delivered: ['merchant', 'system'], // 完单/交付
  cancelled: ['customer', 'merchant'],
}

export const ORDER_STATUS_META: Record<OrderStatus, { label: string; step: number }> = {
  pending_deposit: { label: '待付定金', step: 1 },
  waiting_shoot: { label: '已付定金', step: 2 },
  copying: { label: '待拷贝', step: 3 },
  copied: { label: '拷贝完成', step: 4 },
  selecting: { label: '客户选图', step: 5 },
  retouch_review: { label: '试修待确认', step: 6 },
  pending_balance: { label: '待付尾款', step: 7 },
  delivered: { label: '已交付', step: 8 },
  cancelled: { label: '已取消', step: 0 },
}

/** 交付链路的八个可见阶段（取消不在其中） */
export const FLOW_STEPS: OrderStatus[] = [
  'pending_deposit',
  'waiting_shoot',
  'copying',
  'copied',
  'selecting',
  'retouch_review',
  'pending_balance',
  'delivered',
]

export function isTerminal(status: OrderStatus): boolean {
  return status === 'delivered' || status === 'cancelled'
}

/**
 * 校验并返回目标状态。任何改状态的接口都必须先过这里。
 */
export function assertTransition(from: OrderStatus, to: OrderStatus, actor: Actor): void {
  if (from === to) throw ApiError.conflict(`订单已经是「${ORDER_STATUS_META[to].label}」`, 'SAME_STATUS')
  if (!TRANSITIONS[from].includes(to)) {
    throw ApiError.conflict(
      `不能把订单从「${ORDER_STATUS_META[from].label}」改为「${ORDER_STATUS_META[to].label}」`,
      'ILLEGAL_TRANSITION',
    )
  }
  if (!ACTOR_OF[to].includes(actor)) {
    throw ApiError.forbidden(`当前身份不能把订单改为「${ORDER_STATUS_META[to].label}」`, 'ACTOR_NOT_ALLOWED')
  }
}

/** 还能不能取消：交付/取消后不能再动 */
export function canCancel(status: OrderStatus): boolean {
  return !isTerminal(status)
}
