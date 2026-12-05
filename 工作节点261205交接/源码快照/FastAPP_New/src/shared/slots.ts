/**
 * 时段推导（与后端 FastAPP_Server/src/lib/slots.ts 同一套算法）。
 *
 * 为什么客户端也要有一份：
 *   1. 后端是唯一权威（下单时会再校验一次），客户端这份只用于"选了套系马上能看到时段"的即时反馈；
 *   2. calc 逻辑是纯函数，放 shared 里两端共用同一份实现，不会出现"小程序显示能约、后端说冲突"。
 *
 * 规则（D-14 / D-26 / D-27）：
 *   拍摄时长来自套系；拍完留缓冲；从营业开始时间往后推；已占用的整段不可选。
 */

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
  reason?: 'booked'
}

export interface GenerateSlotsInput {
  opensAt: string
  closesAt: string
  durationMin: number
  bufferMin?: number
  booked?: TimeRange[]
  maxSlots?: number
}

export function minutesOf(hm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim())
  if (!m) return Number.NaN
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return Number.NaN
  return h * 60 + min
}

function toHm(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && aEnd > bStart
}

export function generateSlots(input: GenerateSlotsInput): SlotOption[] {
  const duration = Math.max(0, Math.floor(input.durationMin))
  const buffer = Math.max(0, Math.floor(input.bufferMin ?? 0))
  const maxSlots = input.maxSlots ?? 24
  const open = minutesOf(input.opensAt)
  const close = minutesOf(input.closesAt)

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
    out.push({ start: toHm(cursor), end: toHm(end), available: !taken, ...(taken ? { reason: 'booked' as const } : {}) })
    cursor = end + buffer
  }
  return out
}
