import { z } from 'zod'
import { ApiError } from '../http'

/**
 * 订单留言（order_messages）—— 客户和工作室的唯一沟通通道。
 *
 * 后台早就能看能发（`POST /api/admin/orders/:id/messages`），但小程序端一直没入口，
 * 客户只能看到状态在变、不知道"现在到底在等谁"。这里把"客户侧"的规则收在一处：
 *   - 谁能发 / 能看：只能自己的单（商家走后台接口，权限由 requireMerchant 管）；
 *   - 发什么：1–1000 字，空串/全空格不收；
 *   - 回给客户什么：只有 sender / body / createdAt，不泄漏 created_by 等内部字段。
 *
 * 纯函数 + 一个 schema，不碰数据库 —— 这样越权和字段泄漏两条规则都能直接单测。
 */

export const MESSAGE_STAGES = ['brief', 'prepare', 'shoot', 'retouch', 'deliver', 'after'] as const
export type MessageStage = (typeof MESSAGE_STAGES)[number]

/** 客户留言长度上限：小程序输入框的 maxlength 用同一个数 */
export const CUSTOMER_MESSAGE_MAX = 1000

export const customerMessageSchema = z.object({
  body: z
    .string({ required_error: '写一句想说的话' })
    .trim()
    .min(1, '写一句想说的话')
    .max(CUSTOMER_MESSAGE_MAX, `留言最多 ${CUSTOMER_MESSAGE_MAX} 字`),
})

export type CustomerMessageInput = z.infer<typeof customerMessageSchema>

/**
 * 订单状态 → 留言阶段。
 * 这里不是 IM：每条留言要能回答"这条是哪个阶段说的"，
 * 所以客户发消息时按订单当前进度自动归类，不让前端自己传。
 */
export function messageStageOf(status: string): MessageStage {
  if (status === 'pending_deposit') return 'brief'
  if (status === 'waiting_shoot' || status === 'copying' || status === 'copied' || status === 'selecting') return 'shoot'
  if (status === 'retouch_review' || status === 'pending_balance') return 'retouch'
  return 'deliver'
}

/** 返回给客户（小程序）的留言形状 */
export interface CustomerMessageView {
  sender: 'customer' | 'studio'
  body: string
  createdAt: string
}

/** 数据库行里客户视角需要的三列（其余列只在后台可见） */
export interface OrderMessageRowLike {
  sender: string
  body: string
  created_at: string
}

/**
 * 客户视角的消息：只回 sender / body / createdAt。
 * created_by 是内部账号 id —— 客户不需要，也不该拿到。
 */
export function toCustomerMessage(row: OrderMessageRowLike): CustomerMessageView {
  return {
    sender: row.sender === 'studio' ? 'studio' : 'customer',
    body: row.body,
    createdAt: String(row.created_at),
  }
}

export function toCustomerMessages(rows: OrderMessageRowLike[]): CustomerMessageView[] {
  return rows.map(toCustomerMessage)
}

/**
 * 客户只能操作自己的订单（发留言）。
 * 商家不放宽：工作室有 `/api/admin/orders/:id/messages`，走那边的权限链。
 */
export function assertCustomerOwnsOrder(orderUserId: string, user: { id: string }): void {
  if (orderUserId !== user.id) {
    throw ApiError.forbidden('只能操作自己的订单', 'NOT_ORDER_OWNER')
  }
}
