/**
 * 排期时段生成（纯函数，不碰数据库、不碰 UI）。
 *
 * 为什么不再用「固定三时段」：
 *   旧做法是 settings 里写死 10:00-12:00 / 14:00-16:00 / 16:30-18:30。
 *   那套模板等于假设所有商品都是 2 小时——场照 30 分钟塞进 2 小时的槽里，
 *   一天本来能拍 4 场，实际只卖出 1 场。
 *
 * 现在的规则（对应决策 D-14 / D-26 / D-27）：
 *   1. 每个商品有自己的 duration_min（拍摄时长）
 *   2. 拍完留 buffer_min 缓冲（交通/换装/收拾），缓冲不属于档期，但必须占位
 *   3. 时段从营业开始时间往后推，推满整个营业窗口为止
 *   4. 已占用的时段（含缓冲）整段不可选
 *
 * 这个函数只回答一个问题：「某个日期，某个商品，还有哪些开始时间可选」。
 * 节假日、休息日、过去时间由调用方先过滤——它们属于日历逻辑，不属于算术。
 */

import { minutesOf } from './time'

export interface TimeRange {
  /** HH:mm */
  start: string
  /** HH:mm */
  end: string
}

export interface SlotOption {
  start: string
  end: string
  available: boolean
  /** 不可用的原因，available=false 时才有 */
  reason?: 'booked'
}

export interface SlotInput {
  /** 营业开始，HH:mm */
  opensAt: string
  /** 营业结束，HH:mm（最后一单必须在此之前结束） */
  closesAt: string
  /** 拍摄时长（分钟） */
  durationMin: number
  /** 拍完后的缓冲（分钟），默认 0 */
  bufferMin?: number
  /** 该日期已被占用的区间（含别人的缓冲） */
  booked?: TimeRange[]
  /** 上限，防止参数写错时生成上千个时段 */
  maxSlots?: number
}

function toHm(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && aEnd > bStart
}

export function generateSlots(input: SlotInput): SlotOption[] {
  const duration = Math.max(0, Math.floor(input.durationMin))
  const buffer = Math.max(0, Math.floor(input.bufferMin ?? 0))
  const maxSlots = input.maxSlots ?? 24
  const open = minutesOf(input.opensAt)
  const close = minutesOf(input.closesAt)

  // 参数不成立时返回空数组，而不是抛错——调用方有更完整的上下文去提示用户
  if (!Number.isFinite(open) || !Number.isFinite(close) || close <= open) return []
  if (duration <= 0) return []

  const booked = (input.booked ?? [])
    .map((r) => ({ start: minutesOf(r.start), end: minutesOf(r.end) }))
    .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start)

  const out: SlotOption[] = []
  let cursor = open

  while (cursor + duration <= close && out.length < maxSlots) {
    const end = cursor + duration
    const taken = booked.some((r) => overlaps(cursor, end, r.start, r.end))
    out.push({
      start: toHm(cursor),
      end: toHm(end),
      available: !taken,
      ...(taken ? { reason: 'booked' as const } : {}),
    })
    // 下一单从「本单结束 + 缓冲」开始；缓冲不排单，但会推开后面的可选时间
    cursor = end + buffer
  }

  return out
}

/** 两个区间是否冲突（各自的缓冲都算在各自区间之后），用于提交订单前的复核 */
export function conflicts(
  request: TimeRange,
  exists: TimeRange,
  requestBufferMin = 0,
  existsBufferMin = 0,
): boolean {
  const s = minutesOf(request.start)
  const e = minutesOf(request.end) + Math.max(0, requestBufferMin)
  const es = minutesOf(exists.start)
  const ee = minutesOf(exists.end) + Math.max(0, existsBufferMin)
  if (![s, e, es, ee].every((n) => Number.isFinite(n))) return true
  return overlaps(s, e, es, ee)
}
