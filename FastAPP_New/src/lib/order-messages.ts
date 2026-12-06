import Taro from '@tarojs/taro'
import { STORAGE_KEYS } from '@/shared/constants'
import type { Order, OrderMessage } from '@/shared/types'

/**
 * 「有 N 条新回复」红点的本地已读游标。
 *
 * 为什么记 createdAt 而不是本地 Date.now()：服务端时间是唯一权威，
 * 手机时钟快两分钟会让刚发来的消息永远"已读"，慢两分钟则会红点消不掉。
 * 存的是"已读到的最后一条工作室消息的时间"，比它更新的才算新。
 */

const readKey = (orderId: string) => `${STORAGE_KEYS.msgReadPrefix}${orderId}`

export function getMessageReadAt(orderId: string): string {
  const value = Taro.getStorageSync(readKey(orderId))
  return typeof value === 'string' ? value : ''
}

/** 取消息里最新的 createdAt（没有消息返回空串） */
export function latestMessageAt(messages?: OrderMessage[]): string {
  return (messages ?? []).reduce((max, m) => (m.createdAt > max ? m.createdAt : max), '')
}

/** 打开详情页看到消息后调用：把游标推到最新一条，红点随之消失 */
export function markMessagesRead(order: Pick<Order, 'id' | 'messages'>): void {
  const latest = latestMessageAt(order.messages)
  if (!latest) return
  if (latest > getMessageReadAt(order.id)) {
    Taro.setStorageSync(readKey(order.id), latest)
  }
}

/** 未读工作室回复数：sender=studio 且 createdAt 晚于本地已读游标 */
export function unreadStudioCount(order: Pick<Order, 'id' | 'messages'>): number {
  const readAt = getMessageReadAt(order.id)
  return (order.messages ?? []).filter(m => m.sender === 'studio' && (!readAt || m.createdAt > readAt)).length
}
