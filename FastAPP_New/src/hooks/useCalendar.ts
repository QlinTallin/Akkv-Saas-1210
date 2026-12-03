import { useCallback, useMemo, useState } from 'react'
import { WEEKDAY_HEADERS } from '@/shared/constants'
import { addMonths, daysInMonth, formatMonthCN, monthOf, pad2, todayStr, weekdayIndex } from '@/shared/format'

export interface CalendarCell {
  /** 空串表示补位格 */
  date: string
  day: number
  inMonth: boolean
}

/**
 * 月历：只在内存里算格子，不关心排期数据。
 * 旧代码 booking 和 admin/schedules 各写了一遍月历逻辑。
 */
export function useCalendar(initialMonth?: string) {
  const thisMonth = monthOf(todayStr())
  const [month, setMonth] = useState(initialMonth ?? thisMonth)

  const cells = useMemo<CalendarCell[]>(() => {
    const lead = weekdayIndex(`${month}-01`)
    const total = daysInMonth(month)
    const list: CalendarCell[] = []
    for (let i = 0; i < lead; i += 1) list.push({ date: '', day: 0, inMonth: false })
    for (let day = 1; day <= total; day += 1) {
      list.push({ date: `${month}-${pad2(day)}`, day, inMonth: true })
    }
    return list
  }, [month])

  const prev = useCallback(() => setMonth((m) => addMonths(m, -1)), [])
  const next = useCallback(() => setMonth((m) => addMonths(m, 1)), [])
  const reset = useCallback(() => setMonth(thisMonth), [thisMonth])

  return {
    month,
    setMonth,
    monthLabel: formatMonthCN(month),
    weekHeaders: WEEKDAY_HEADERS,
    cells,
    prev,
    next,
    reset,
    /** 不允许倒退到已过去的月份 */
    canPrev: month > thisMonth,
  }
}
