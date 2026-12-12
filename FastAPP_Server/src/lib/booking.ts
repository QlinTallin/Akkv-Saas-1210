/**
 * 下单 / 改签的服务端校验（纯函数，不碰数据库）。
 *
 * 背景：排期从「预插时段行」改成了动态生成（lib/slots.ts + schedule_windows 手排），
 * schedule_slots 里不一定有对应行。所以"能不能约这一档"必须由数据规则判断，
 * 而不是"数据库里存不存在这一行"：
 *   1. 结束晚于开始，且时长达标（不能把 2 小时的正片塞进 30 分钟的空档）
 *   2. 落在营业时间内
 *   3. 有手排时段时，必须完整落在某个手排时段内，且没到该时段容量上限
 *   4. 与已占用的单不冲突（双方的缓冲都算）
 *
 * 校验通过返回，否则抛 ApiError（400/409），路由层统一转成 JSON。
 */
import { ApiError } from '../http'
import { conflicts, type TimeRange } from './slots'
import { minutesOf } from './time'

export interface BookingHours {
  opensAt: string
  closesAt: string
}

/** 商家手排时段；used = 该时段里已经排了几单（由调用方按当天订单算） */
export interface BookingWindow {
  start: string
  end: string
  capacity: number
  used?: number
}

export interface BookableRequest extends TimeRange {
  /** 套系拍摄时长（分钟）；<=0 表示没有时长约束 */
  durationMin: number
  bufferMin?: number
}

export interface BookableInput {
  request: BookableRequest
  hours: BookingHours
  /** 空数组 = 这天没有手排，按营业时间自动切分 */
  windows?: BookingWindow[]
  /** 已占用区间（start/end 已包含各自缓冲） */
  booked?: TimeRange[]
}

/** 两个区间是否相交（闭开区间） */
export function overlapsRange(a: TimeRange, b: TimeRange): boolean {
  const as = minutesOf(a.start)
  const ae = minutesOf(a.end)
  const bs = minutesOf(b.start)
  const be = minutesOf(b.end)
  if (![as, ae, bs, be].every((n) => Number.isFinite(n))) return true
  return as < be && ae > bs
}

/** 区间内已有几单（容量校验用） */
export function countInWindow(booked: TimeRange[], window: BookingWindow): number {
  return booked.filter((r) => overlapsRange(r, window)).length
}

export function assertBookable(input: BookableInput): void {
  const req = input.request
  const start = minutesOf(req.start)
  const end = minutesOf(req.end)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    throw ApiError.badRequest('结束时间要晚于开始时间', 'BAD_SLOT_RANGE')
  }

  // 时长：正片 120 分钟不能让客户选个 30 分钟的空档糊弄过去（改签也走这里）
  const duration = Math.max(0, Math.floor(req.durationMin ?? 0))
  if (duration > 0 && end - start < duration) {
    throw ApiError.conflict('这个时段装不下该套系的拍摄时长，请换一个时间', 'SLOT_TOO_SHORT')
  }

  // 营业时间：手排时段本身已在营业时间内，但客户/桌面端可以直连接口绕过前端
  if (start < minutesOf(input.hours.opensAt) || end > minutesOf(input.hours.closesAt)) {
    throw ApiError.badRequest('时段超出了营业时间，先去「营业与规则」改营业时间', 'OUT_OF_BUSINESS_HOURS')
  }

  const windows = input.windows ?? []
  if (windows.length) {
    const host = windows.find((w) => minutesOf(w.start) <= start && end <= minutesOf(w.end))
    if (!host) {
      throw ApiError.conflict('这个开始时间不在商家手排的时段内，请换一个时间', 'SLOT_OUT_OF_WINDOW')
    }
    if (Number(host.capacity) <= 0) {
      throw ApiError.conflict('这天已排满，不接单，换一天吧', 'DAY_FULL')
    }
    const used = Number(host.used ?? 0)
    if (used >= Number(host.capacity)) {
      throw ApiError.conflict('该时段已约满，请换一个时间', 'SLOT_FULL')
    }
  }

  for (const exists of input.booked ?? []) {
    if (conflicts(req, exists, Math.max(0, req.bufferMin ?? 0), 0)) {
      throw ApiError.conflict('该时段已被预约，请换一个时间', 'SLOT_CONFLICT')
    }
  }
}
