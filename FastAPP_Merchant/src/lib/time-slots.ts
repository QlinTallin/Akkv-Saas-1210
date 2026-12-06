import type { ScheduleWindow } from '@/api/types'

/** 原版「添加排期」用的时间候选：08:00–23:00，每 30 分钟一档 */
export const TIME_SLOTS: string[] = (() => {
  const out: string[] = []
  for (let m = 8 * 60; m <= 23 * 60; m += 30) {
    out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`)
  }
  return out
})()

export function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

export function hhmmOf(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** 正片模版：10:00–18:00 每 2 小时，共 4 档（与原版一致） */
export const PRESET_ZHENGPIAN: ScheduleWindow[] = [
  { start: '10:00', end: '12:00' },
  { start: '12:00', end: '14:00' },
  { start: '14:00', end: '16:00' },
  { start: '16:00', end: '18:00' },
]

/** 场照模版：10:00–16:30 每半小时，共 13 档（与原版一致） */
export const PRESET_CHANGZHAO: ScheduleWindow[] = (() => {
  const out: ScheduleWindow[] = []
  for (let m = minutesOf('10:00'); m < minutesOf('16:30'); m += 30) {
    out.push({ start: hhmmOf(m), end: hhmmOf(m + 30) })
  }
  return out
})()

/** 两个时段是否重叠（首尾相接不算冲突） */
export function overlaps(a: ScheduleWindow, b: ScheduleWindow): boolean {
  return minutesOf(a.start) < minutesOf(b.end) && minutesOf(b.start) < minutesOf(a.end)
}

/** 找出与目标时段冲突的已有排期，返回第一条（没有冲突返回 null） */
export function findConflict(
  windows: ScheduleWindow[],
  target: ScheduleWindow,
): ScheduleWindow | null {
  return windows.find((w) => overlaps(w, target)) ?? null
}

/** 按开始时间排序并去重，保证写后端时顺序稳定 */
export function normalizeWindows(windows: ScheduleWindow[]): ScheduleWindow[] {
  const seen = new Set<string>()
  const out: ScheduleWindow[] = []
  for (const w of windows) {
    const key = `${w.start}-${w.end}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(w)
  }
  return out.sort((a, b) => minutesOf(a.start) - minutesOf(b.start))
}
