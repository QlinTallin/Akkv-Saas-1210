import { useEffect, useState } from 'react'
import { api, ApiError, type DayWindow, type ScheduleTemplate } from '../../api'
import { Button } from '../../ui'

/**
 * 空单排期：商家排"今天接几场、几点到几点"。
 *
 * 有手排时段 → 小程序预约页只显示这些；删光 → 回到"营业时间 + 套系时长"自动切分。
 * capacity = 0 表示这段排了但**不接单**（用来手动造"已满"），1 以上是能接几单。
 */
export interface WindowDraft {
  start: string
  end: string
  capacity: number
}

export function useDayWindows(date?: string, photographer?: string) {
  const [list, setList] = useState<WindowDraft[]>([])
  const [custom, setCustom] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    if (!date || !photographer) return
    let alive = true
    api
      .adminWindows(date, photographer)
      .then((r: { windows: DayWindow[] }) => {
        if (!alive) return
        setList(r.windows.map((w) => ({ start: w.startTime, end: w.endTime, capacity: w.capacity })))
        setCustom(r.windows.length > 0)
        setMsg('')
      })
      .catch(() => alive && setMsg('读不到这天的时段'))
    return () => {
      alive = false
    }
  }, [date, photographer])

  return { list, setList, custom, setCustom, msg, setMsg }
}

function plusHour(hhmm: string): string {
  const [h, m] = hhmm.split(':').map((x) => Number(x) || 0)
  const total = Math.min(23 * 60 + 30, h * 60 + m + 60)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

export default function DayWindows({
  date,
  photographer,
  onSaved,
  bare = false,
}: {
  date: string
  photographer: 'qinglin' | 'xiaqi'
  onSaved: () => void | Promise<void>
  /** 嵌在别人的卡片里时用：不要再套一层 rail-card，也不要自己那行标题 */
  bare?: boolean
}) {
  const { list, setList, custom, setCustom, msg, setMsg } = useDayWindows(date, photographer)
  const [busy, setBusy] = useState(false)
  const [tplOpen, setTplOpen] = useState(false)
  const [menuFor, setMenuFor] = useState<number | null>(null)
  const [tpls, setTpls] = useState<ScheduleTemplate[]>([])
  const [tplName, setTplName] = useState('')

  useEffect(() => {
    if (!tplOpen) return
    api
      .scheduleTemplates()
      .then(setTpls)
      .catch(() => setMsg('模板读取失败'))
  }, [tplOpen, setMsg])

  async function saveAsTemplate() {
    const name = tplName.trim()
    if (!name) return
    if (!list.length) {
      setMsg('先排至少一段再存模板')
      return
    }
    try {
      await api.createScheduleTemplate({
        name,
        photographer: null,
        windows: list.map((w) => ({ start: w.start, end: w.end, capacity: w.capacity })),
      })
      setTplName('')
      setTpls(await api.scheduleTemplates())
      setMsg(`模板「${name}」已保存`)
    } catch (e) {
      setMsg((e as ApiError).message || '存模板失败')
    }
  }

  function patch(i: number, next: Partial<WindowDraft>) {
    setList(list.map((w, j) => (j === i ? { ...w, ...next } : w)))
  }

  async function save() {
    setBusy(true)
    setMsg('')
    try {
      const r = await api.saveWindows({ date, photographer, windows: list.map((w) => ({ start: w.start, end: w.end, capacity: w.capacity })) })
      setList(r.windows.map((w) => ({ start: w.startTime, end: w.endTime, capacity: w.capacity })))
      setCustom(r.windows.length > 0)
      setMsg(r.windows.length ? `已保存 ${r.windows.length} 段（其中 ${r.windows.filter((w) => w.capacity === 0).length} 段标记为不接单）` : '已清空，回到自动切分')
      await onSaved()
    } catch (e) {
      setMsg((e as ApiError).message || '保存失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={bare ? 'day-windows-bare' : 'rail-card'}>
      {bare ? null : (
        <div className="rail-title">
          可约时段 <i>{list.length === 0 ? '自动切分' : '手排'}</i>
        </div>
      )}
      {list.length ? (
        <p className="field-hint" style={{ margin: '0 0 8px' }}>
          数量填 0 = 这段排了但不接单。
        </p>
      ) : null}

      <div className="win-list">
        {list.map((w, i) => (
          <div className={`win-row${menuFor === i ? ' is-menu' : ''}`} key={`${w.start}-${i}`} onClick={() => setMenuFor(menuFor === i ? null : i)}>
            <input className="input sm" type="time" value={w.start} onClick={(e) => e.stopPropagation()} onChange={(e) => patch(i, { start: e.target.value })} aria-label="开始" />
            <span className="win-dash">–</span>
            <input className="input sm" type="time" value={w.end} onClick={(e) => e.stopPropagation()} onChange={(e) => patch(i, { end: e.target.value })} aria-label="结束" />
            <div className="win-meta">
              <label className="win-cap">
                可接
                <input
                  className="input sm num"
                  type="number"
                  min={0}
                  max={20}
                  onClick={(e) => e.stopPropagation()}
                  value={w.capacity}
                  onChange={(e) => patch(i, { capacity: Number(e.target.value) || 0 })}
                  title="0 = 排了但不接单（手动造满）"
                />
                单
                {w.capacity === 0 ? <em className="win-off">不接单</em> : null}
              </label>
              <button className="win-del" onClick={() => setList(list.filter((_, j) => j !== i))} aria-label="删除这个时段">
                ✕
              </button>
            </div>
            {menuFor === i ? (
              <div className="win-menu" onClick={(e) => e.stopPropagation()}>
                <button
                  onClick={() => {
                    patch(i, { capacity: 0 })
                    setMenuFor(null)
                  }}
                >
                  设为已满
                </button>
                <button
                  onClick={() => {
                    setList(list.filter((_, j) => j !== i))
                    setMenuFor(null)
                  }}
                >
                  删除这段
                </button>
              </div>
            ) : null}
          </div>
        ))}
      </div>

      <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
        <Button onClick={() => setList([...list, { start: list.length ? list[list.length - 1].end : '10:00', end: plusHour(list.length ? list[list.length - 1].end : '10:00'), capacity: 1 }])}>
          + 时段
        </Button>
        <div className="tpl-wrap">
          <Button onClick={() => setTplOpen(true)}>常用模板</Button>
          {tplOpen ? (
            <>
              <div className="pe-mask" onClick={() => setTplOpen(false)} />
              <div className="pe-panel" style={{ left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }}>
                <div className="pe-head">
                  <b>常用时间模板</b>
                  <button className="icon-btn" onClick={() => setTplOpen(false)} aria-label="关闭">✕</button>
                </div>
                <p className="field-hint" style={{ margin: 0 }}>
                  套用后还要点「保存」才会生效。模板在「设置 › 常用时间模板」里增删。
                </p>
                {tpls.length === 0 ? (
                  <p className="field-hint" style={{ margin: '2px 0 8px' }}>还没有模板，排好三段后点下面存一个。</p>
                ) : (
                  tpls.map((t) => (
                    <div className="tpl-item" key={t.id}>
                      <button
                        className="tpl-apply"
                        onClick={() => {
                          setList(t.windows.map((w) => ({ start: w.start, end: w.end, capacity: w.capacity })))
                          setTplOpen(false)
                          setMsg(`套用了「${t.name}」，记得点保存`)
                        }}
                      >
                        <b>{t.name}</b>
                        <small>{t.windows.map((w) => `${w.start}-${w.end}`).join(' / ')}</small>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : null}
        </div>
        <Button variant="primary" loading={busy} onClick={() => void save()}>
          保存
        </Button>
        {custom ? (
          <button
            className="link-btn"
            onClick={() => {
              setList([])
              setCustom(false)
            }}
          >
            清空
          </button>
        ) : null}
      </div>
      {msg ? <div className="hold-msg">{msg}</div> : null}
    </div>
  )
}
