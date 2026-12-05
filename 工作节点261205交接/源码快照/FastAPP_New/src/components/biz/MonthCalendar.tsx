import { View } from '@tarojs/components'
import { useCalendar } from '@/hooks/useCalendar'
import { addMonths, todayStr } from '@/shared/format'
import type { ScheduleDay, ServiceType } from '@/shared/types'

/** 空档分两种颜色：正片 / 场照。颜色写死内联，不用 tailwind 的透明色类（本机有类没被生成过） */
const MODE_COLOR: Record<ServiceType, { dot: string; bg: string; text: string; label: string }> = {
  zhengpian: { dot: '#a94e66', bg: 'rgba(169,78,102,0.12)', text: '#8d3f55', label: '正片可约' },
  changzhao: { dot: '#5b6e9c', bg: 'rgba(91,110,156,0.12)', text: '#46587f', label: '场照可约' },
}
/** 未指定日型（正片/场照都能约）用中性灰，仍可点选 */
const ANY_COLOR = { dot: '#9aa1ad', bg: 'rgba(154,161,173,0.12)', text: '#5f6879', label: '可约' }
const FULL_COLOR = { dot: '#c98a8a', bg: 'transparent', text: '#9aa1ad', label: '已满' }
const REST_COLOR = { dot: '#cfd4dd', bg: 'transparent', text: '#b3b9c4', label: '休息' }

export interface MonthCalendarProps {
  days: ScheduleDay[]
  selected?: string
  onSelect: (date: string) => void
  onMonthChange?: (month: string) => void
  /** 后台模式：显示每天已约数量 */
  showLoad?: boolean
}

/**
 * 月历 + 排期状态。
 * 空档按服务类型分色：正片（玫瑰红）／场照（青蓝），已满与休息不上色。
 * 旧版只有一个"可预约"，客户看不出这天是拍正片还是场照。
 */
export function MonthCalendar({ days, selected, onSelect, onMonthChange, showLoad = false }: MonthCalendarProps) {
  const cal = useCalendar()
  const today = todayStr()
  const byDate = new Map(days.map((d) => [d.date, d]))

  const changeMonth = (delta: 1 | -1) => {
    const next = addMonths(cal.month, delta)
    cal.setMonth(next)
    onMonthChange?.(next)
  }

  return (
    <View>
      <View className="mb-3 flex items-center justify-between">
        <View
          className={`i-mdi-chevron-left h-6 w-6 ${cal.canPrev ? 'text-foreground/70' : 'text-muted-foreground/25'}`}
          onClick={() => cal.canPrev && changeMonth(-1)}
        />
        <View className="text-[15px] font-medium text-foreground">{cal.monthLabel}</View>
        <View className="i-mdi-chevron-right h-6 w-6 text-foreground/70" onClick={() => changeMonth(1)} />
      </View>

      {/* 列宽用内联 grid-template-columns：
          实测本机基础库下 `grid-cols-7` 这条 class 没被生成，只剩 display:grid → 塌成单列。 */}
      <View className="mb-1" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)' }}>
        {cal.weekHeaders.map((w) => (
          <View key={w} className="py-1 text-center text-[12px] text-muted-foreground">
            {w}
          </View>
        ))}
      </View>

      <View style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)' }}>
        {cal.cells.map((cell, index) => {
          if (!cell.inMonth) {
            return <View key={`empty-${index}`} style={{ height: 50 }} />
          }
          const day = byDate.get(cell.date)
          const status = day?.status ?? 'rest'
          // 日型优先取新字段 kind；历史数据只有 mode（漫展日），兜底兼容
          const dayKind: ServiceType | null = day?.kind ?? day?.mode ?? null
          const isPast = cell.date < today
          const isSelected = cell.date === selected
          // 只要「开放且非过去」就能选：日型只决定圆点颜色，不再限制可约性
          const open = status === 'open' && !isPast
          const tone = open && dayKind ? MODE_COLOR[dayKind] : open ? ANY_COLOR : status === 'full' ? FULL_COLOR : REST_COLOR
          const booked = day?.slots.reduce((sum, s) => sum + s.booked, 0) ?? 0

          return (
            <View
              key={cell.date}
              className="flex flex-col items-center justify-center"
              style={{ height: 50, padding: 2 }}
              onClick={() => open && onSelect(cell.date)}
            >
              <View
                className="flex flex-col items-center justify-center rounded-xl"
                style={{
                  width: 38,
                  height: 44,
                  background: isSelected ? '#a94e66' : open ? tone.bg : 'transparent',
                }}
              >
                <View
                  className="text-[15px] leading-none"
                  style={{
                    fontWeight: isSelected ? 600 : 400,
                    color: isSelected ? '#ffffff' : open ? tone.text : '#b9bfc9',
                  }}
                >
                  {cell.day}
                </View>
                <View
                  className="mt-1 rounded-full"
                  style={{ width: 5, height: 5, background: isSelected ? '#ffffff' : tone.dot }}
                />
                {showLoad ? (
                  <View className="mt-0.5 text-[9px] leading-none text-muted-foreground">{booked || ''}</View>
                ) : null}
              </View>
            </View>
          )
        })}
      </View>

      <View className="mt-3 flex flex-wrap items-center justify-center gap-3">
        {(Object.keys(MODE_COLOR) as ServiceType[]).map((m) => (
          <View key={m} className="flex items-center gap-1">
            <View className="rounded-full" style={{ width: 5, height: 5, background: MODE_COLOR[m].dot }} />
            <View className="text-[11px] text-muted-foreground">{MODE_COLOR[m].label}</View>
          </View>
        ))}
        <View className="flex items-center gap-1">
          <View className="rounded-full" style={{ width: 5, height: 5, background: ANY_COLOR.dot }} />
          <View className="text-[11px] text-muted-foreground">{ANY_COLOR.label}</View>
        </View>
        <View className="flex items-center gap-1">
          <View className="rounded-full" style={{ width: 5, height: 5, background: FULL_COLOR.dot }} />
          <View className="text-[11px] text-muted-foreground">已满</View>
        </View>
        <View className="flex items-center gap-1">
          <View className="rounded-full" style={{ width: 5, height: 5, background: REST_COLOR.dot }} />
          <View className="text-[11px] text-muted-foreground">休息</View>
        </View>
      </View>
    </View>
  )
}
