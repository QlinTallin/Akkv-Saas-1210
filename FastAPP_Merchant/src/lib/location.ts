import type { Order } from '@/api/types'

/**
 * 地点展示的唯一一份规则。
 *
 * 后端 orders.location_type 只有 outdoor / comic_con（老数据里另有 studio），
 * 前端曾经直接拼接「地点类型 · 详情」，于是正片/影棚单会多出一行孤零零的
 * 「外拍 · 」（详情为空），用户看到的就是「正片下面还有定位显示」。
 *
 * 规则（与产品确认）：
 * - studio（影棚）：只显示「影棚」，不显示任何具体地址；
 * - outdoor / comic_con：有详情才拼「外拍 · 二沙岛公园」，没详情只显示类型；
 * - 未知类型：有详情显示详情，否则返回空串（调用方不渲染这一行）。
 */
export const PLACE_LABEL: Record<string, string> = {
  outdoor: '外拍',
  studio: '影棚',
  comic_con: '漫展现场',
  comic: '漫展现场',
}

export function placeLine(order: Pick<Order, 'locationType' | 'locationDetail'>): string {
  const type = order.locationType
  if (type === 'studio') return '影棚'
  const label = PLACE_LABEL[type] ?? type ?? ''
  const detail = (order.locationDetail ?? '').trim()
  if (!label) return detail
  if (!detail) return label
  return `${label} · ${detail}`
}
