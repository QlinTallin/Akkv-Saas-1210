import { type ScheduleDay } from '../../api'

const WEEK = ['一', '二', '三', '四', '五', '六', '日']

function pad2(n: number) {
  return String(n).padStart(2, '0')
}

type Cell = { date: string; day: number; out: boolean }

function cellsOf(month: string): Cell[] {
  const [y, m] = month.split('-').map(Number)
  const offset = (new Date(y, m - 1, 1).getDay() + 6) % 7
  const total = new Date(y, m, 0).getDate()
  const cells: Cell[] = []
  for (let i = 0; i < offset; i += 1) cells.push({ date: '', day: 0, out: true })
  for (let d = 1; d <= total; d += 1) cells.push({ date: `${month}-${pad2(d)}`, day: d, out: false })
  return cells
}

/**
 * 小月历：只回答"哪天有单、哪天满、哪天休"，点一天跳到那周。
 *
 * 为什么独立成一个组件：排期页已经有周视图，月历只是导航，
 * 混在一个文件里改周视图的样式会连带改坏它。
 */
export default function MiniMonth({
  month,
  days,
  photographer,
  picked,
  onPick,
}: {
  month: string
  days: ScheduleDay[]
  photographer: string
  picked?: string
  onPick: (date: string) => void
}) {
  const mine = days.filter((d) => d.photographer === photographer)
  const byDate = new Map(mine.map((d) => [d.date, d]))
  const cells = cellsOf(month)

  return (
    <div className="mini-month">
      <div className="mini-week">
        {WEEK.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div className="mini-grid">
        {cells.map((c, i) => {
          if (c.out) return <span key={`o${i}`} className="mini-cell out" />
          const day = byDate.get(c.date)
          const rest = day?.status === 'rest'
          const full = !rest && (day?.remainMin ?? 1) <= 0
          const busy = !rest && (day?.capacityMin ?? 0) > (day?.remainMin ?? 0)
          const kind = day?.kind ?? null
          const cls = ['mini-cell', kind ? 'has-kind' : '', rest ? 'rest' : '', full ? 'full' : '', busy ? 'busy' : '', picked === c.date ? 'on' : '']
            .filter(Boolean)
            .join(' ')
          const kindLabel = kind === 'zhengpian' ? '正片日' : kind === 'changzhao' ? '场照日' : ''
          return (
            <button
              key={c.date}
              type="button"
              className={cls}
              onClick={() => onPick(c.date)}
              title={`${c.date}${kindLabel ? ` ${kindLabel}` : ''}${rest ? ' 休息' : full ? ' 已满' : busy ? ' 有单' : ' 空档'}`}
            >
              <span className="mini-day">{c.day}</span>
              {kind ? <span className={`mini-kind ${kind === 'zhengpian' ? 'zp' : 'cz'}`}>{kind === 'zhengpian' ? '正' : '场'}</span> : null}
            </button>
          )
        })}
      </div>
      <div className="mini-legend">
        <span><i className="lg busy" />有单</span>
        <span><i className="lg full" />已满</span>
        <span><i className="lg rest" />休息</span>
        <span><i className="lg zp" />正片日</span>
        <span><i className="lg cz" />场照日</span>
      </div>
    </div>
  )
}
