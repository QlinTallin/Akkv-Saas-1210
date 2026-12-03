/**
 * 行程确认的离线队列。
 *
 * 漫展现场经常没信号（馆内屏蔽 + 人多），勾选不能因此丢失。
 * 每次点击先写本地队列，再尝试发送；发送成功才把那条从队列里删掉。
 * 服务端接口是幂等的（同一 id + state 重复提交结果一致），所以重发无害。
 */
import AsyncStorage from '@react-native-async-storage/async-storage'
import type { EquipCheck } from '@/api/types'

const KEY = 'fastapp.equipQueue'

export interface QueuedCheck {
  orderId: string
  itemId: string
  state: EquipCheck
  note?: string
  at: number
}

export async function readQueue(): Promise<QueuedCheck[]> {
  const raw = await AsyncStorage.getItem(KEY)
  if (!raw) return []
  try {
    const list = JSON.parse(raw) as QueuedCheck[]
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

async function writeQueue(list: QueuedCheck[]): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(list))
}

/** 同一件设备的后一次勾选覆盖前一次，队列不会越积越长 */
export async function enqueue(q: QueuedCheck): Promise<void> {
  const list = await readQueue()
  const next = list.filter((x) => !(x.orderId === q.orderId && x.itemId === q.itemId))
  next.push(q)
  await writeQueue(next)
}

export async function removeQueued(orderId: string, itemIds: string[]): Promise<void> {
  const list = await readQueue()
  await writeQueue(list.filter((x) => !(x.orderId === orderId && itemIds.includes(x.itemId))))
}

/** 按单聚合成接口要的形状 */
export function groupByOrder(list: QueuedCheck[]): Map<string, QueuedCheck[]> {
  const map = new Map<string, QueuedCheck[]>()
  for (const q of list) {
    const arr = map.get(q.orderId) ?? []
    arr.push(q)
    map.set(q.orderId, arr)
  }
  return map
}
