import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../auth'
import { api, type DayDetail, type Order, type PhotoPackage, type ScheduleDay } from '../api'
import DayOrders from './schedule/DayOrders'
import DayWindows from './schedule/DayWindows'
import MiniMonth from './schedule/MiniMonth'
import FreeBoard, { useFreeBoard, type FreeItem } from '../components/FreeBoard'
import { Badge, Button, Card, Empty, STATUS_META, yuan } from '../ui'

const PEOPLE = [
  { value: 'qinglin', label: '青麟' },
  { value: 'xiaqi', label: '夏七' },
] as const

/** 日型三态：正片日只能约正片、场照日只能约场照、未指定两种都能约 */
const DAY_KINDS = [
  { value: 'zhengpian', label: '正片日' },
  { value: 'changzhao', label: '场照日' },
  { value: null, label: '未指定' },
] as const

/** '10:00' + 90 分钟，用来给"再加一个时段"填一个合理的默认值 */
function addHour(hhmm: string): string {
  const [h, m] = hhmm.split(':').map((x) => Number(x) || 0)
  const total = Math.min(23 * 60 + 59, h * 60 + m + 60)
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function mondayOf(d: Date): Date {
  const c = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const day = c.getDay() || 7
  c.setDate(c.getDate() - (day - 1))
  return c
}

/** 月份加减，只用来翻月历 */
function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`
}

const WEEK_LABEL = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

/** 一天的营业时长（营业时间没取到时兜底 10:00-19:00） */
const DAY_MIN = 9 * 60

/**
 * 拍摄排期 = 周视图。行是摄影师，列是一周七天。
 *
 * 为什么不是月历：排期这件事要回答的是"这周谁还空着、哪个时段撞了"，
 * 月历回答不了"谁"，只能回答"这天能不能约"。周视图一屏看完两个人的一周。
 *
 * 单元格里的"剩余 540 分"来自后端按时长算出来的 capacityMin/remainMin，
 * 前端不自己算 —— 否则改了套系时长两边就对不上。
 */
export default function Schedule() {
  const [weekStart, setWeekStart] = useState(() => ymd(mondayOf(new Date())))
  const [days, setDays] = useState<ScheduleDay[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  // 空单排期面板默认落在「今天 + 第一个摄影师」：原来初值是 null，进页面右边全空，
  // 得先点格子才出内容。排期页最常用的就是今天，没理由让人多点一次。
  const [pick, setPick] = useState<{ date: string; photographer: string } | null>(() => ({
    date: ymd(new Date()),
    photographer: 'qinglin',
  }))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [slotMenu, setSlotMenu] = useState<string | null>(null)
  const [monthDays, setMonthDays] = useState<ScheduleDay[]>([])
  const [monthDays2, setMonthDays2] = useState<ScheduleDay[]>([])
  const [calMonth, setCalMonth] = useState(() => ymd(new Date()).slice(0, 7))
  const [calPhotographer, setCalPhotographer] = useState<'qinglin' | 'xiaqi'>('qinglin')
  const { user } = useAuth()
  // 摄影师只显示自己这一行：row 用 PEOPLE.filter 时按这个判断
  const mine = user?.role === 'photographer' ? user.photographer : null
  const people = mine ? PEOPLE.filter((p) => p.value === mine) : PEOPLE
  const [packages, setPackages] = useState<PhotoPackage[]>([])


  // 月历单独取一次：周视图只看这一周，但"哪天忙、哪天休"要看整月才排得开。
  useEffect(() => {
    let alive = true
    api
      .adminSchedules(calMonth, calPhotographer)
      .then((a) => {
        if (alive) setMonthDays(a)
      })
      .catch(() => {
        if (alive) setMonthDays([])
      })
    return () => {
      alive = false
    }
  }, [calMonth, days, calPhotographer])

  // 翻周时把月历跟过去 —— 否则"周日跳到下个月"之后，月历还停在上个月，看着像没数据。
  // 0.5.4：不用 useEffect 跟随。默认（今天 12-04，本周一 11-30）会把月历拽到 11 月，
  // 今天在图里选不中；而且 React StrictMode 开发态 effect 跑两遍，首帧保护会失效。
  // 所以改成显式动作：所有翻周的地方统一走 jumpWeek()，默认月历停在"今天所在的月"。
  function jumpWeek(next: string) {
    setWeekStart(next)
    setCalMonth(next.slice(0, 7))
  }


  const monthCells = useMemo(() => {
    const [y, m] = calMonth.split('-').map(Number)
    const offset = (new Date(y, m - 1, 1).getDay() + 6) % 7
    const total = new Date(y, m, 0).getDate()
    const cells: { date: string; day: number; out: boolean }[] = []
    for (let i = 0; i < offset; i += 1) cells.push({ date: '', day: 0, out: true })
    for (let d = 1; d <= total; d += 1) cells.push({ date: `${calMonth}-${pad2(d)}`, day: d, out: false })
    return cells
  }, [calMonth])

  const monthMap = useMemo(() => {
    const map = new Map<string, ScheduleDay[]>()
    for (const d of monthDays) {
      const list = map.get(d.date) ?? []
      list.push(d)
      map.set(d.date, list)
    }
    return map
  }, [monthDays])

  useEffect(() => {
    let alive = true
    api
      .site()
      .then((r) => alive && setPackages(r.packages))
      .catch(() => alive && setPackages([]))
    return () => {
      alive = false
    }
  }, [])

  const weekDates = useMemo(() => {
    const [y, m, d] = weekStart.split('-').map(Number)
    return Array.from({ length: 7 }, (_, i) => ymd(new Date(y, m - 1, d + i)))
  }, [weekStart])

  // 打开就不让用户面对空白：默认选中本周今天（不在本周则选周一）
  useEffect(() => {
    if (pick) return
    const today = ymd(new Date())
    const date = weekDates.includes(today) ? today : weekDates[0]
    setPick({ date, photographer: calPhotographer })
  }, [pick, weekDates, calPhotographer])


  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      // 一周可能跨月（比如 11-30 到 12-06），两个月的档期都得取，
      // 否则周二到周日没有 day 数据，格子会显示成"0 场 / —"，看起来像订单没进来。
      const months = Array.from(new Set([weekStart.slice(0, 7), weekDates[6].slice(0, 7)]))
      const [dayLists, list] = await Promise.all([
        Promise.all(months.map((m) => Promise.all([api.adminSchedules(m, 'qinglin'), api.adminSchedules(m, 'xiaqi')]))),
        api.adminOrders({}),
      ])
      setDays(dayLists.flat(2))
      setOrders(list)
      setPick((prev) => prev ?? { date: ymd(new Date()), photographer: 'qinglin' })
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [weekStart, weekDates])

  useEffect(() => {
    void load()
  }, [load])

  const dayOf = useMemo(() => {
    const map = new Map<string, ScheduleDay>()
    for (const d of days) map.set(`${d.date}|${d.photographer}`, d)
    return map
  }, [days])

  const ordersOn = useCallback(
    (date: string, photographer: string) =>
      orders.filter((o) => o.scheduledDate === date && o.photographer === photographer && o.status !== 'cancelled'),
    [orders],
  )

  const weekOrders = useMemo(
    () => orders.filter((o) => o.status !== 'cancelled' && weekDates.includes(o.scheduledDate)),
    [orders, weekDates],
  )
  const pending = useMemo(() => weekOrders.filter((o) => o.status === 'pending_deposit'), [weekOrders])
  const fullDays = useMemo(
    () =>
      weekDates.reduce(
        (n, date) => n + PEOPLE.filter((p) => dayOf.get(`${date}|${p.value}`)?.status === 'full').length,
        0,
      ),
    [weekDates, dayOf],
  )
  const util = useMemo(() => {
    // 每天每人的可售时长是 9 小时（10:00–19:00，后端 businessHours 的结果）减休息日；
    // 占用用订单的实际时长（含单后缓冲）。不依赖 day 数据在不在，跨月时也算得对。
    const dayMin = 9 * 60
    let used = 0
    let cap = 0
    for (const date of weekDates) {
      for (const p of PEOPLE) {
        const d = dayOf.get(`${date}|${p.value}`)
        if (d?.status === 'rest') continue
        cap += d?.capacityMin || dayMin
        const booked = ordersOn(date, p.value).reduce((s, o) => s + (o.durationMin ?? 120) + 30, 0)
        used += booked
      }
    }
    return cap === 0 ? 0 : Math.min(100, Math.round((used / cap) * 100))
  }, [weekDates, dayOf, ordersOn])

  /** 点某个空余时段：直接把这天转成手排，再按选择改这一段 */
  async function slotAction(start: string, end: string, mode: 'full' | 'remove') {
    if (!pick || !dayDetail) return
    const rows = dayDetail.slots
      .filter((sl) => (mode === 'remove' ? sl.start !== start : true))
      .map((sl) => ({
        start: sl.start.slice(0, 5),
        end: sl.end.slice(0, 5),
        capacity: sl.start === start ? 0 : sl.available ? 1 : 1,
      }))
    setBusy(true)
    setError('')
    try {
      await api.saveWindows({ date: pick.date, photographer: pick.photographer as 'qinglin' | 'xiaqi', windows: rows })
      await load()
      setSlotMenu(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : '设置失败')
    } finally {
      setBusy(false)
    }
  }

  /** 当天已满：把这一天所有手排时段的"可接数量"压到 0（排了但不接单） */
  async function markFull() {
    if (!pick) return
    setBusy(true)
    setError('')
    try {
      const r = await api.adminWindows(pick.date, pick.photographer as 'qinglin' | 'xiaqi')
      const w = r.windows ?? []
      if (!w.length) {
        setError('这天还没手排时段：先在「+ 时段」排一次，再一键设为已满')
        return
      }
      await api.saveWindows({
        date: pick.date,
        photographer: pick.photographer as 'qinglin' | 'xiaqi',
        windows: w.map((x) => ({ start: x.startTime, end: x.endTime, capacity: 0 })),
      })
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : '设置失败')
    } finally {
      setBusy(false)
    }
  }

  async function toggleRest() {
    if (!pick) return
    const d = dayOf.get(`${pick.date}|${pick.photographer}`)
    const toRest = d?.status !== 'rest'
    if (toRest && !window.confirm(`把 ${pick.date} 标记为休息？客户就约不到这天了。`)) return
    setBusy(true)
    setError('')
    try {
      await api.setScheduleDay({
        date: pick.date,
        photographer: pick.photographer as 'qinglin' | 'xiaqi',
        status: toRest ? 'rest' : 'open',
      })
      await load()
    } catch (e) {
      if ((e as { code?: string }).code === 'DAY_HAS_ACTIVE_ORDERS') {
        if (window.confirm(`${(e as Error).message}\n\n仍然要关掉这天吗？`)) {
          try {
            await api.setScheduleDay({
              date: pick.date,
              photographer: pick.photographer as 'qinglin' | 'xiaqi',
              status: 'rest',
              force: true,
            })
            await load()
          } catch (e2) {
            setError(e2 instanceof Error ? e2.message : '操作失败')
          }
        }
      } else {
        setError(e instanceof Error ? e.message : '操作失败')
      }
    } finally {
      setBusy(false)
    }
  }

  async function setDayKind(kind: 'zhengpian' | 'changzhao' | null) {
    if (!pick) return
    setBusy(true)
    setError('')
    try {
      await api.setDayKind(pick.date, pick.photographer as 'qinglin' | 'xiaqi', kind)
      // 日型会影响小程序端能约的套系，改完立刻刷新当天数据
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : '设置日型失败')
    } finally {
      setBusy(false)
    }
  }

  const pickedDay = pick ? dayOf.get(`${pick.date}|${pick.photographer}`) : undefined
  const pickedOrders = pick ? ordersOn(pick.date, pick.photographer) : []
  const pickedIncome = pickedOrders.reduce((s, o) => s + (o.paidAmount ?? 0), 0)

  // 这天到底开了几个位置、哪个满了 —— 直接问服务端按「营业时间 + 默认时长」切出来的结果
  const [dayDetail, setDayDetail] = useState<DayDetail | null>(null)
  useEffect(() => {
    if (!pick) {
      setDayDetail(null)
      return
    }
    let alive = true
    api
      .dayDetail(pick.date, pick.photographer)
      .then((d) => {
        if (alive) setDayDetail(d)
      })
      .catch(() => {
        if (alive) setDayDetail(null)
      })
    return () => {
      alive = false
    }
  }, [pick?.date, pick?.photographer])

  const CARD_NAME: Record<string, string> = {
    cal: '月历',
    windows: '当天排期',
    day: '这天摘要',
    today: '今天',
  }

  // 12 栅格 × 44px 行：默认排布，可以拖到任意位置。
  // 0.5.4 默认界面调整：第二行左边"这天摘要"（日型 + 休息/满单），右边一整块
  // "今天"（当天订单 + 待确认预约合并），不再让三张短卡在右侧堆成一列空格子。
  const DEFAULT_BOARD: FreeItem[] = [
    { id: 'cal', x: 0, y: 0, w: 4, h: 10 },
    { id: 'windows', x: 4, y: 0, w: 8, h: 10 },
    { id: 'day', x: 0, y: 10, w: 4, h: 8 },
    { id: 'today', x: 4, y: 10, w: 8, h: 9 },
  ]
  const board = useFreeBoard('schedule', DEFAULT_BOARD)

  const pickHint = (
    <div className="rail-card">
      <div className="rail-title">先选一天</div>
      <p className="field-hint" style={{ margin: 0 }}>
        点周视图里的格子，或点上面的月历；选中后这里会变成「排班 + 当天订单」。
      </p>
    </div>
  )

  const cards: Record<string, ReactNode> = {
    cal: (
      <div className="rail-card">
        <div className="rail-title">
          <span className="cal-nav">
            <button type="button" className="icon-btn" onClick={() => setCalMonth(shiftMonth(calMonth, -1))} aria-label="上个月">
              ‹
            </button>
            <b>{calMonth}</b>
            <button type="button" className="icon-btn" onClick={() => setCalMonth(shiftMonth(calMonth, 1))} aria-label="下个月">
              ›
            </button>
          </span>
          <i>点一天跳到那周</i>
        </div>
        <MiniMonth
          month={calMonth}
          days={monthDays}
          photographer={calPhotographer}
          picked={pick?.date}
          onPick={(date) => {
            jumpWeek(ymd(mondayOf(new Date(`${date}T00:00:00`))))
            setPick({ date, photographer: calPhotographer })
          }}
        />
        <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
          {people.map((p) => (
            <button key={p.value} className={`chip ${calPhotographer === p.value ? 'active' : ''}`} onClick={() => setCalPhotographer(p.value)}>
              {p.label}
            </button>
          ))}
        </div>
      </div>
    ),
    windows: pick ? (
      // 一张卡回答三个问题：这天开几个位置、几个被订了、具体几点。
      // 数据来自 /api/schedules/day（公开接口，按营业时间 + 默认时长现场切）。
      <div className="rail-card">
        <div className="rail-title">
          当天排期 <i>{pick.date} · {PEOPLE.find((p) => p.value === pick.photographer)?.label ?? ''}</i>
        </div>
        {!dayDetail ? (
          <p className="field-hint" style={{ margin: 0 }}>正在算这天能排几场…</p>
        ) : dayDetail.status === 'rest' ? (
          <p className="field-hint" style={{ margin: 0 }}>这天标记为休息（不接单）。</p>
        ) : (
          <>
            <div className="slot-stats">
              <span><b>{dayDetail.slots.length}</b> 个位置</span>
              <span className="booked"><b>{dayDetail.slots.filter((x) => !x.available).length}</b> 已订</span>
              <span className="free"><b>{dayDetail.slots.filter((x) => x.available).length}</b> 空余</span>
              <span className="muted">{dayDetail.customSlots ? '手排' : '自动'} · 每场 {dayDetail.durationMin} 分钟</span>
            </div>
            <div className="slot-list">
              {dayDetail.slots.map((sl) => {
                const hit = pickedOrders.find((o) => (o.slotStart ?? '').slice(0, 5) === sl.start.slice(0, 5))
                return (
                  <div
                    className={`slot-row ${sl.available ? 'free' : 'booked'}${slotMenu === sl.start ? ' is-menu' : ''}`}
                    key={sl.start}
                    onClick={() => (sl.available ? setSlotMenu(slotMenu === sl.start ? null : sl.start) : null)}
                  >
                    <span className="slot-time">{sl.start.slice(0, 5)}–{sl.end.slice(0, 5)}</span>
                    {hit ? (
                      <span className="slot-body">
                        <b>{hit.packageName ?? '套系'}</b>
                        <em>{hit.contactName || '客户'} · {yuan(hit.paidAmount ?? 0)}</em>
                      </span>
                    ) : (
                      <span className="slot-body">
                        <b>{sl.available ? '空余' : '已订'}</b>
                        <em>{sl.available ? '可约' : '占用'}</em>
                      </span>
                    )}
                    {slotMenu === sl.start ? (
                      <div className="win-menu" onClick={(e) => e.stopPropagation()}>
                        <button onClick={() => void slotAction(sl.start, sl.end, 'full')}>设为已满</button>
                        <button onClick={() => void slotAction(sl.start, sl.end, 'remove')}>删除这段</button>
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
          </>
        )}
        <div className="rail-sub">手排时段</div>
        <DayWindows bare date={pick.date} photographer={pick.photographer as 'qinglin' | 'xiaqi'} onSaved={() => { void load(); setDayDetail(null) }} />
      </div>
    ) : pickHint,
    day: (
      <div className="rail-card">
        <div className="rail-title">
          这天 <i>{pick?.date ?? '--'}</i>
        </div>
        <div className="day-facts">
          <div>
            <span>剩余可约</span>
            <b>
              {Math.floor((pickedDay?.remainMin ?? 0) / 60)}h{(pickedDay?.remainMin ?? 0) % 60 ? `${(pickedDay?.remainMin ?? 0) % 60}m` : ''}
            </b>
          </div>
          <div>
            <span>当天已收</span>
            <b>{yuan(pickedIncome)}</b>
          </div>
          <div>
            <span>状态</span>
            <b>{pickedDay?.status === 'rest' ? '休息' : '营业'}</b>
          </div>
        </div>
        <div className="sched-groups">
          <div className="field">
            <span className="field-label">
              日型
              <small>未指定＝正片 / 场照都能约</small>
            </span>
            <div className="chips">
              {DAY_KINDS.map((k) => (
                <button
                  key={k.label}
                  className={`chip ${(pickedDay?.kind ?? null) === k.value ? 'active' : ''}`}
                  disabled={busy || !pick}
                  onClick={() => void setDayKind(k.value)}
                  title={k.value === null ? '未指定：正片和场照都能约' : `这天只能约${k.label.slice(0, 2)}类套系`}
                >
                  {k.label}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="field-label">
              当天状态
              <small>{pickedDay?.status === 'rest' ? '休息日不接单' : '休息 / 满单都会挡住新预约'}</small>
            </span>
            <div className="row" style={{ gap: 8 }}>
              <Button onClick={() => void toggleRest()} disabled={busy || !pick}>
                {pickedDay?.status === 'rest' ? '恢复营业' : '当天休息'}
              </Button>
              <Button onClick={() => void markFull()} disabled={busy || !pick || pickedDay?.status === 'rest'}>
                当天已满
              </Button>
            </div>
          </div>
        </div>
      </div>
    ),
    today: pick ? (
      // 0.5.4：把原来分开的「当天订单」和「待确认预约」合成一张卡，
      // 左边是当天订单（可建单 / 改时间），右边是本周待确认的预约。
      <div className="rail-card">
        <div className="rail-title">
          今天 <i>{pick.date} · {PEOPLE.find((p) => p.value === pick.photographer)?.label ?? ''}</i>
        </div>
        <div className="sched-today">
          <div className="sched-today-orders">
            <DayOrders
              bare
              date={pick.date}
              photographer={pick.photographer as 'qinglin' | 'xiaqi'}
              orders={pickedOrders}
              packages={packages}
              onChanged={load}
            />
          </div>
          <div className="sched-today-pending">
            <div className="rail-sub sched-pending-title">待确认预约 {pending.length ? `· ${pending.length} 单` : ''}</div>
            {pending.length === 0 ? (
              <Empty title="都确认过了" hint="本周没有待付定金的单" />
            ) : (
              <div className="stack" style={{ gap: 0 }}>
                {pending.map((o) => (
                  <div key={o.id} className="sched-pending-row" title={`${o.contactName} · ${o.packageName} · ${yuan(o.depositAmount)}`}>
                    <span className="n">
                      {o.contactName} · {o.packageName}
                    </span>
                    <span className="t">
                      {o.scheduledDate.slice(5)} {o.slotStart ?? ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    ) : (
      pickHint
    ),
  }

  return (
    <>
      <div className="toolbar">
        <div className="row">
          <Button onClick={() => jumpWeek(ymd(new Date(+weekStart.slice(0, 4), +weekStart.slice(5, 7) - 1, +weekStart.slice(8, 10) - 7)))}>
            ‹ 上一周
          </Button>
          <Button onClick={() => jumpWeek(ymd(mondayOf(new Date())))}>本周</Button>
          <Button
            onClick={() => jumpWeek(ymd(new Date(+weekStart.slice(0, 4), +weekStart.slice(5, 7) - 1, +weekStart.slice(8, 10) + 7)))}
          >
            下一周 ›
          </Button>
          <span className="muted">
            {weekDates[0].slice(5)} → {weekDates[6].slice(5)}
            {weekDates[0].slice(0, 7) !== weekDates[6].slice(0, 7) ? '（跨月）' : ''}
          </span>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <Button onClick={() => void load()}>刷新</Button>
          <Button variant={board.editing ? 'primary' : 'default'} onClick={() => board.setEditing(!board.editing)}>
            {board.editing ? '完成编辑' : '编辑布局'}
          </Button>
        </div>
      </div>

      {error ? (
        <Card>
          <p className="error-text">{error}</p>
        </Card>
      ) : null}

      <div className="grid grid-4">
        <Card className="stat sage">
          <div className="stat-label">本周场次</div>
          <div className="stat-value">{weekOrders.length}</div>
          <div className="stat-hint">两个人加起来</div>
        </Card>
        <Card className="stat lavender">
          <div className="stat-label">待确认预约</div>
          <div className="stat-value">{pending.length}</div>
          <div className="stat-hint">还没付定金的单</div>
        </Card>
        <Card className="stat mist">
          <div className="stat-label">已排满</div>
          <div className="stat-value">{fullDays}</div>
          <div className="stat-hint">人天（照这个数就知道该推哪天）</div>
        </Card>
        <Card className="stat rose">
          <div className="stat-label">档期利用率</div>
          <div className="stat-value">{util}%</div>
          <div className="stat-hint">已占时长 / 营业总时长</div>
        </Card>
      </div>

      {loading ? (
        <Card>
          <p className="muted">加载中…</p>
        </Card>
      ) : (
        <Card>
          <div className="card-title">这一周</div>
          <div className="week">
            <div />
            {WEEK_LABEL.map((label, i) => (
              <div key={label} className="week-head">
                {label}
                <b>{weekDates[i].slice(5)}</b>
              </div>
            ))}
            {PEOPLE.map((p) => (
              <div key={p.value} style={{ display: 'contents' }}>
                <div className="week-row-label">
                  {p.label}
                  <small>{weekOrders.filter((o) => o.photographer === p.value).length} 场</small>
                </div>
                {weekDates.map((date) => {
                  const d = dayOf.get(`${date}|${p.value}`)
                  const list = ordersOn(date, p.value)
                  const on = pick?.date === date && pick.photographer === p.value
                  // 后端没给这一天（比如跨月、或档期接口挂了）时，用订单自己算，
                  // 否则有单的格子会显示 "0 场 —"，看起来像数据丢了
                  const capMin = d?.capacityMin ?? DAY_MIN
                  const usedMin = list.reduce((sum, o) => sum + (o.durationMin ?? 120) + 30, 0)
                  const remain = d?.remainMin ?? Math.max(0, capMin - usedMin)
                  const cap = capMin
                  const usedPct = cap === 0 ? 0 : Math.round(((cap - remain) / cap) * 100)
                  const isRest = d?.status === 'rest'
                  const isFull = !isRest && remain <= 0 && list.length > 0
                  const cls = ['week-cell', isRest ? 'rest' : '', isFull ? 'full' : '', on ? 'on' : '']
                    .filter(Boolean)
                    .join(' ')
                  return (
                    <div
                      key={date}
                      className={cls}
                      role="button"
                      tabIndex={0}
                      onClick={() => setPick({ date, photographer: p.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') setPick({ date, photographer: p.value })
                      }}
                    >
                      <div className="cell-head">
                        <span className="n">{isRest ? '休' : `${list.length} 场`}</span>
                        <span className="t">
                          {isRest ? '不接单' : `剩 ${Math.floor(remain / 60)}h${remain % 60 ? `${remain % 60}m` : ''}`}
                        </span>
                      </div>
                      <div className="blocks">
                        {list.slice(0, 3).map((o) => (
                          <span
                            key={o.id}
                            className={`blk${o.serviceType === 'changzhao' ? ' chz' : ''}`}
                            title={`${o.slotStart}-${o.slotEnd} ${o.contactName ?? ''} ${o.packageName ?? ''}`}
                          >
                            <b>
                              {o.slotStart}-{o.slotEnd}
                            </b>
                            <i>
                              {(o.contactName ?? '客户').slice(0, 4)}·{o.packageName ?? ''}
                            </i>
                          </span>
                        ))}
                        {list.length > 3 ? <span className="more">还有 {list.length - 3} 场</span> : null}
                        {list.length === 0 && !isRest ? <span className="free">空档可约</span> : null}
                      </div>
                      <span className="b">
                        <i style={{ width: `${usedPct}%` }} />
                      </span>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </Card>
      )}

      {board.editing ? (
        <div className="board-bar">
          <span>
            拖动卡片顶部那条灰带移动位置；拖右下角的小三角改大小（吸附到 12 栅格 / 44px 行）。
          </span>
          <span className="row" style={{ gap: 6 }}>
            <button className="link-btn" onClick={() => board.reset()}>
              恢复默认
            </button>
            <Button variant="primary" onClick={() => board.setEditing(false)}>
              完成
            </Button>
          </span>
        </div>
      ) : null}

      <FreeBoard
        items={board.items}
        editing={board.editing}
        labels={CARD_NAME}
        render={(id) => cards[id] ?? null}
        onUpdate={board.update}
        onCommit={board.commit}
      />
    </>
  )
}
