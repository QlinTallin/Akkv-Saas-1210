import { exec, one, query, tx } from '../db'
import { mapScheduleDay, type ScheduleDayRow, type ScheduleSlotRow } from '../lib/mappers'
import { addMinutes, datesOfMonth, daysInMonth, isMonth, minutesOf, pad2, todayStr, weekdayOf } from '../lib/time'
import { newId } from '../lib/id'
import { generateSlots, type TimeRange } from '../lib/slots'
import { assertBookable, countInWindow } from '../lib/booking'
import { ApiError } from '../http'
import { tenantId } from '../lib/tenant'

/**
 * 营业参数。
 *
 * 旧做法是把 10:00-12:00 / 14:00-16:00 / 16:30-18:30 三个时段写死在 settings 里，
 * 等于假设"所有商品都是两小时"。场照 30 分钟塞进 2 小时的槽里，一天只能卖一场。
 *
 * 现在只保留「几点开门、几点关门」，时段由每个商品的 duration_min 现场推算（见 lib/slots.ts）。
 */
export interface BusinessHours {
  opensAt: string
  closesAt: string
  /** 商品没配时长时的兜底 */
  defaultDurationMin: number
  defaultBufferMin: number
  /** 一天里至少要能塞下这么长，才算"还有档期" */
  minSellableMin: number
  /** 每周固定休息的日子（0=周日，1=周一…） */
  closedWeekdays: number[]
}

export const DEFAULT_HOURS: BusinessHours = {
  opensAt: '10:00',
  closesAt: '19:00',
  defaultDurationMin: 120,
  defaultBufferMin: 30,
  minSellableMin: 30,
  closedWeekdays: [1],
}

/** 从 settings 读营业参数；配置坏了不能让排期接口挂掉 */
export async function loadBusinessHours(): Promise<BusinessHours> {
  const row = await one<{ v: unknown }>('SELECT v FROM settings WHERE k = ? LIMIT 1', ['businessHours'])
  if (!row) return DEFAULT_HOURS
  try {
    const raw = typeof row.v === 'string' ? JSON.parse(row.v) : row.v
    const o = (raw ?? {}) as Partial<BusinessHours>
    const hm = (v: unknown, fallback: string) => (/^\d{2}:\d{2}$/.test(String(v ?? '')) ? String(v) : fallback)
    return {
      opensAt: hm(o.opensAt, DEFAULT_HOURS.opensAt),
      closesAt: hm(o.closesAt, DEFAULT_HOURS.closesAt),
      defaultDurationMin: Number(o.defaultDurationMin) > 0 ? Number(o.defaultDurationMin) : DEFAULT_HOURS.defaultDurationMin,
      defaultBufferMin: Number(o.defaultBufferMin) >= 0 ? Number(o.defaultBufferMin) : DEFAULT_HOURS.defaultBufferMin,
      minSellableMin: Number(o.minSellableMin) > 0 ? Number(o.minSellableMin) : DEFAULT_HOURS.minSellableMin,
      closedWeekdays: Array.isArray(o.closedWeekdays) ? o.closedWeekdays.map((n) => Number(n)) : DEFAULT_HOURS.closedWeekdays,
    }
  } catch {
    return DEFAULT_HOURS
  }
}

interface BookingRow {
  slot_start: string
  slot_end: string
  duration_min: number | null
  buffer_min: number | null
}

/** 某天已占用的区间（含各自的缓冲），排期与下单复核都用它 */
export async function bookedRanges(date: string, photographer: string): Promise<TimeRange[]> {
  const rows = await query<BookingRow>(
    `SELECT slot_start, slot_end, duration_min, buffer_min FROM orders
     WHERE scheduled_date = ? AND photographer = ? AND status <> 'cancelled' AND tenant_id = ?`,
    [date, photographer, tenantId()],
  )
  return rows.map((r) => {
    const buffer = Math.max(0, Number(r.buffer_min ?? 0))
    if (!buffer) return { start: r.slot_start, end: r.slot_end }
    const end = minutesOf(r.slot_end) + buffer
    const hh = String(Math.floor(end / 60)).padStart(2, '0')
    const mm = String(end % 60).padStart(2, '0')
    return { start: r.slot_start, end: `${hh}:${mm}` }
  })
}

/**
 * 按需生成某月的「日期骨架」（只写 schedule_days，不再预插时段）。
 *
 * 为什么不再预插时段：
 *   时段原本是模板（三个 2 小时槽），商品时长一变，模板就是错的。
 *   现在时段由 /day 接口按 packageId 现场算，数据库只记"这天开不开门、是不是漫展"。
 * 生成是幂等的：已存在的日期不会重复插入。
 */
export async function ensureMonth(month: string, photographer: string): Promise<void> {
  if (!isMonth(month)) throw ApiError.badRequest('month 需为 YYYY-MM', 'BAD_MONTH')
  const dates = datesOfMonth(month)
  const hours = await loadBusinessHours()
  const today = todayStr()
  // 用当月最后一天，而不是硬编码 -31：二月传 2026-02-31 会被 MySQL 判成非法日期
  const monthEnd = `${month}-${pad2(daysInMonth(month))}`

  // 这个月覆盖到的漫展（用来把当天标成场照模式并带上地点）
  const cons = await query<{ name: string; start_date: string; end_date: string; location: string }>(
    'SELECT name, start_date, end_date, location FROM comic_cons WHERE start_date <= ? AND end_date >= ? AND tenant_id = ?',
    [`${monthEnd}`, `${month}-01`, tenantId()],
  )

  const existingDays = await query<{ date: string }>(
    'SELECT date FROM schedule_days WHERE photographer = ? AND date BETWEEN ? AND ? AND tenant_id = ?',
    [photographer, `${month}-01`, `${monthEnd}`, tenantId()],
  )
  const haveDay = new Set(existingDays.map((d) => d.date))

  for (const date of dates) {
    const weekday = weekdayOf(date)
    const isPast = date < today
    let status: 'open' | 'full' | 'rest' = hours.closedWeekdays.includes(weekday) ? 'rest' : 'open'
    if (isPast) status = 'rest'

    const con = cons.find((c) => date >= c.start_date && date <= c.end_date)
    const mode = con ? 'changzhao' : null
    const location = con ? con.location : null

    if (!haveDay.has(date)) {
      await exec(
        `INSERT INTO schedule_days (id, date, photographer, mode, status, location, tenant_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE mode = VALUES(mode), location = VALUES(location)`,
        [newId(), date, photographer, mode, status, location, tenantId()],
      )
      haveDay.add(date)
    } else if (con) {
      // 已有记录但后来加了漫展：补上模式和地点（不覆盖运营手工改过的 rest）
      await exec(
        'UPDATE schedule_days SET mode = ?, location = ? WHERE date = ? AND photographer = ? AND mode IS NULL AND tenant_id = ?',
        [mode, location, date, photographer, tenantId()],
      )
    }
  }
}

interface ApiScheduleDayOut {
  date: string
  photographer: string
  mode: string | null
  /** 日型：正片日 / 场照日 / 未指定（null） */
  kind: 'zhengpian' | 'changzhao' | null
  status: string
  location?: string
  slots: Array<{ id: string; start: string; end: string; capacity: number; booked: number }>
  /** 当天剩余可排时长（分钟），日历上显示"还剩 4 小时"用 */
  remainMin: number
  capacityMin: number
}

/**
 * 取某月排期。
 * status 的判定不再依赖"三个时段是否都满了"，而是「当天还剩多少分钟」：
 *   剩余 >= minSellableMin → open；否则 full；周一/已过 → rest。
 */
export async function getMonthSchedule(month: string, photographer: string): Promise<ApiScheduleDayOut[]> {
  await ensureMonth(month, photographer)
  const monthEnd = `${month}-${pad2(daysInMonth(month))}`
  const hours = await loadBusinessHours()
  const capacityMin = Math.max(0, minutesOf(hours.closesAt) - minutesOf(hours.opensAt))

  const days = await query<ScheduleDayRow>(
    'SELECT date, photographer, mode, kind, status, location FROM schedule_days WHERE photographer = ? AND date BETWEEN ? AND ? AND tenant_id = ? ORDER BY date',
    [photographer, `${month}-01`, `${monthEnd}`, tenantId()],
  )

  const orders = await query<{ scheduled_date: string; slot_start: string; slot_end: string; duration_min: number | null; buffer_min: number | null }>(
    `SELECT scheduled_date, slot_start, slot_end, duration_min, buffer_min FROM orders
     WHERE photographer = ? AND scheduled_date BETWEEN ? AND ? AND status <> 'cancelled' AND tenant_id = ?`,
    [photographer, `${month}-01`, `${monthEnd}`, tenantId()],
  )

  const usedByDate = new Map<string, number>()
  for (const o of orders) {
    const duration = Number(o.duration_min ?? 0) > 0 ? Number(o.duration_min) : hours.defaultDurationMin
    const buffer = Number(o.buffer_min ?? hours.defaultBufferMin)
    const used = usedByDate.get(o.scheduled_date) ?? 0
    usedByDate.set(o.scheduled_date, used + duration + Math.max(0, buffer))
  }

  // 商家点了「一键当日已满」→ 当天手排时段全部 capacity=0。
  // 这类日子营业时长上可能还剩很多分钟，但客户端一档也约不上，所以日历必须显示「已满」。
  const windowRows = await query<{ date: string; capacity: number | string }>(
    'SELECT date, capacity FROM schedule_windows WHERE photographer = ? AND date BETWEEN ? AND ? AND tenant_id = ?',
    [photographer, `${month}-01`, monthEnd, tenantId()],
  )
  const windowStats = new Map<string, { total: number; zero: number }>()
  for (const r of windowRows) {
    const key = String(r.date).slice(0, 10)
    const stat = windowStats.get(key) ?? { total: 0, zero: 0 }
    stat.total += 1
    if (Number(r.capacity) <= 0) stat.zero += 1
    windowStats.set(key, stat)
  }

  const emptySlots: ScheduleSlotRow[] = []
  return days.map((d) => {
    const base = mapScheduleDay(d, emptySlots) as unknown as ApiScheduleDayOut
    const used = usedByDate.get(d.date) ?? 0
    const remainMin = Math.max(0, capacityMin - used)
    base.remainMin = remainMin
    base.capacityMin = capacityMin
    // 运营手工设的 rest 不动；其余按剩余时长判断
    if (base.status !== 'rest' && remainMin < hours.minSellableMin) base.status = 'full'
    else if (base.status === 'full' && remainMin >= hours.minSellableMin) base.status = 'open'
    // 手排时段全被标成 capacity=0（「一键当日已满」）→ 营业时长上还有空也算已满
    const wstat = windowStats.get(String(d.date).slice(0, 10))
    if (base.status !== 'rest' && wstat && wstat.total > 0 && wstat.zero === wstat.total) base.status = 'full'
    return base
  })
}

export interface DayDetail {
  date: string
  photographer: string
  status: string
  mode: string | null
  /** 日型：正片日 / 场照日 / 未指定（null） */
  kind: 'zhengpian' | 'changzhao' | null
  location?: string
  durationMin: number
  bufferMin: number
  slots: Array<{ start: string; end: string; available: boolean; reason?: 'booked' | 'full' }>
  /** 这天是否用了商家手排时段（true 时 slots 就是他排的那几个，不再按套系时长自动切） */
  customSlots?: boolean
}
/** 某一天，某个商品，还有哪些开始时间可选 */
export async function getDayDetail(
  date: string,
  photographer: string,
  packageId?: string,
): Promise<DayDetail> {
  const hours = await loadBusinessHours()
  const day = await one<{
    date: string
    status: string
    mode: string | null
    kind: 'zhengpian' | 'changzhao' | null
    location: string | null
  }>(
    'SELECT date, status, mode, kind, location FROM schedule_days WHERE date = ? AND photographer = ? AND tenant_id = ? LIMIT 1',
    [date, photographer, tenantId()],
  )

  let durationMin = hours.defaultDurationMin
  let bufferMin = hours.defaultBufferMin
  if (packageId) {
    const pkg = await one<{ duration_min: number | null; buffer_min: number | null; active: number }>(
      'SELECT duration_min, buffer_min, active FROM packages WHERE id = ? AND tenant_id = ? LIMIT 1',
      [packageId, tenantId()],
    )
    if (pkg && pkg.active === 1) {
      if (Number(pkg.duration_min) > 0) durationMin = Number(pkg.duration_min)
      if (pkg.buffer_min !== null && pkg.buffer_min !== undefined) bufferMin = Number(pkg.buffer_min)
    }
  }

  const booked = await bookedRanges(date, photographer)

  // 商家手排过这天的时段 → 以他排的为准（他排的就是"今天能拍几场、几点到几点"）
  const custom = await listWindows(date, photographer)
  const slots = custom.length
    ? custom.map((w) => {
        // capacity=0 = 商家把这档标成「已满」：客户看得到时段、但选不了。
        // 这与 rest（整天不接单、客户端看不到任何时段）是两个概念，别混。
        if (w.capacity <= 0) {
          return { start: w.startTime, end: w.endTime, available: false, reason: 'full' as const }
        }
        const clash = booked.some((b) => overlaps(w.startTime, w.endTime, b.start, b.end))
        return { start: w.startTime, end: w.endTime, available: !clash, ...(clash ? { reason: 'booked' as const } : {}) }
      })
    : generateSlots({
        opensAt: hours.opensAt,
        closesAt: hours.closesAt,
        durationMin,
        bufferMin,
        booked,
      })

  return {
    date,
    photographer,
    status: day?.status ?? 'rest',
    mode: day?.mode ?? null,
    kind: day?.kind ?? null,
    ...(day?.location ? { location: day.location } : {}),
    durationMin,
    bufferMin,
    slots,
    customSlots: custom.length > 0,
  }
}

export interface BookSlotInput {
  date: string
  photographer: string
  slotStart: string
  slotEnd: string
  durationMin: number
  bufferMin: number
}

/**
 * 下单时占位。
 *
 * 两件事要同时成立：
 *   1. 并发安全：同一时刻两个人抢同一个开始时间，只能成一个（FOR UPDATE 锁当天订单）
 *   2. 缓冲也占位：12:00 的单结束 + 30 分钟缓冲，12:15 的单不能进来
 *
 * 时段不再是预插的模板行，所以这里用 UPSERT 写一条"这一档被占了"的记录（booked 计数）。
 */
export async function bookSlot(
  conn: { query: (sql: string, params: unknown[]) => Promise<unknown> },
  input: BookSlotInput,
): Promise<void> {
  const [locked] = (await conn.query(
    `SELECT slot_start, slot_end, duration_min, buffer_min FROM orders
     WHERE scheduled_date = ? AND photographer = ? AND status <> 'cancelled' AND tenant_id = ? FOR UPDATE`,
    [input.date, input.photographer, tenantId()],
  )) as unknown as [BookingRow[]]

  const [restRows] = (await conn.query(
    'SELECT status FROM schedule_days WHERE date = ? AND photographer = ? AND tenant_id = ? LIMIT 1 FOR UPDATE',
    [input.date, input.photographer, tenantId()],
  )) as unknown as [[{ status: string }] | []]
  if (restRows?.[0]?.status === 'rest') {
    throw ApiError.conflict('这天不接单（休息日），换一天吧', 'DAY_REST')
  }

  const hours = await loadBusinessHours()
  // 手排时段（含 capacity=0 的「一键当日已满」）由 assertBookable 统一校验，
  // 不再依赖 schedule_slots 里预插的行 —— 时段本来就是动态生成的。
  const [dayWindows] = (await conn.query(
    'SELECT start_time, end_time, capacity FROM schedule_windows WHERE date = ? AND photographer = ? AND tenant_id = ?',
    [input.date, input.photographer, tenantId()],
  )) as unknown as [Array<{ start_time: string; end_time: string; capacity: number | string }> | []]

  const booked = (locked ?? []).map((row) => ({
    start: row.slot_start,
    end: addMinutes(row.slot_end, Math.max(0, Number(row.buffer_min ?? 0))),
  }))
  const windows = (dayWindows ?? []).map((w) => {
    const win = {
      start: String(w.start_time).slice(0, 5),
      end: String(w.end_time).slice(0, 5),
      capacity: Number(w.capacity),
    }
    return { ...win, used: countInWindow(booked, win) }
  })

  assertBookable({
    request: {
      start: input.slotStart,
      end: input.slotEnd,
      durationMin: input.durationMin,
      bufferMin: input.bufferMin,
    },
    hours,
    windows,
    booked,
  })

  await conn.query(
    `INSERT INTO schedule_slots (id, date, photographer, start_time, end_time, capacity, booked, tenant_id)
     VALUES (?, ?, ?, ?, ?, 1, 1, ?)
     ON DUPLICATE KEY UPDATE booked = booked + 1, end_time = VALUES(end_time)`,
    [newId(), input.date, input.photographer, input.slotStart, input.slotEnd, tenantId()],
  )
}

/**
 * 取消订单时释放时段。
 *
 * conn 传入时在调用方事务里执行 —— 取消订单要「改状态 + 退券 + 释放排期」原子完成，
 * 释放排期若走连接池另开连接，事务回滚时就可能出现「订单没取消、档期却放出去了」。
 */
export async function releaseSlot(
  date: string,
  photographer: string,
  slotStart: string,
  conn?: { query: (sql: string, params: unknown[]) => Promise<unknown> },
): Promise<void> {
  const run = async (sql: string, params: unknown[]): Promise<void> => {
    if (conn) await conn.query(sql, params)
    else await exec(sql, params)
  }
  await run(
    'UPDATE schedule_slots SET booked = GREATEST(booked - 1, 0) WHERE date = ? AND photographer = ? AND start_time = ? AND tenant_id = ?',
    [date, photographer, slotStart, tenantId()],
  )
  await run('UPDATE schedule_days SET status = ? WHERE date = ? AND photographer = ? AND status = ? AND tenant_id = ?', [
    'open',
    date,
    photographer,
    'full',
    tenantId(),
  ])
}

// ------------------------------------------------------------
// 商家手排时段（schedule_windows）
// ------------------------------------------------------------

export interface DayWindow {
  id: string
  startTime: string
  endTime: string
  capacity: number
}

/** 两个时间区间是否有交集（闭开区间，端点相接不算冲突） */
function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return minutesOf(aStart) < minutesOf(bEnd) && minutesOf(bStart) < minutesOf(aEnd)
}

export async function listWindows(date: string, photographer: string): Promise<DayWindow[]> {
  const rows = await query<{ id: string; start_time: string; end_time: string; capacity: number | string }>(
    `SELECT id, start_time, end_time, capacity FROM schedule_windows
      WHERE date = ? AND photographer = ? AND tenant_id = ? ORDER BY start_time`,
    [date, photographer, tenantId()],
  )
  return rows.map((r) => ({
    id: r.id,
    startTime: String(r.start_time).slice(0, 5),
    endTime: String(r.end_time).slice(0, 5),
    // 注意不能写 `Number(r.capacity) || 1`：capacity=0（已满）会被兜底成 1，
    // 商家设的「已满」第二天回来一看又变成可约了。
    capacity: r.capacity === null || r.capacity === undefined ? 1 : Number(r.capacity),
  }))
}

export interface WindowInput {
  start: string
  end: string
  capacity?: number
}

/**
 * 整组替换某天的时段（前端一次提交整天，不做逐条增删，简单且幂等）。
 * 校验：格式、结束晚于开始、时段之间不重叠、不超出营业时间。
 */
export async function replaceWindows(
  date: string,
  photographer: string,
  windows: WindowInput[],
): Promise<DayWindow[]> {
  const hours = await loadBusinessHours()
  const seen: WindowInput[] = []
  for (const w of windows) {
    if (!/^\d{2}:\d{2}$/.test(w.start) || !/^\d{2}:\d{2}$/.test(w.end)) {
      throw new Error('BAD_WINDOW_TIME')
    }
    if (minutesOf(w.end) <= minutesOf(w.start)) throw new Error('BAD_WINDOW_RANGE')
    if (minutesOf(w.start) < minutesOf(hours.opensAt) || minutesOf(w.end) > minutesOf(hours.closesAt)) {
      throw new Error('OUT_OF_BUSINESS_HOURS')
    }
    for (const prev of seen) {
      if (overlaps(prev.start, prev.end, w.start, w.end)) throw new Error('WINDOW_OVERLAP')
    }
    seen.push(w)
  }

  await tx(async (conn) => {
    await conn.query('DELETE FROM schedule_windows WHERE date = ? AND photographer = ? AND tenant_id = ?', [
      date,
      photographer,
      tenantId(),
    ])
    for (const w of seen) {
      await conn.query(
        'INSERT INTO schedule_windows (id, date, photographer, start_time, end_time, capacity, tenant_id) VALUES (?,?,?,?,?,?,?)',
        [newId(), date, photographer, w.start, w.end, Math.min(20, Math.max(0, Math.floor(w.capacity ?? 1))), tenantId()],
      )
    }
    // 顺手把这一天标记成营业（排了时段就说明要接单），rest 状态由人手动改回去
    await conn.query(
      `INSERT INTO schedule_days (id, date, photographer, status, tenant_id) VALUES (?,?,?,'open',?)
       ON DUPLICATE KEY UPDATE status = IF(status = 'rest', 'open', status)`,
      [newId(), date, photographer, tenantId()],
    )
  })
  return listWindows(date, photographer)
}
