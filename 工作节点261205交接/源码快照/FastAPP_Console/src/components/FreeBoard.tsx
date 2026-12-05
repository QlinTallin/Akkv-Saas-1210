import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

/**
 * 自由布局容器：卡片可以拖到任意位置、右下角拖拽改大小。
 *
 * 坐标单位不是像素而是"格"：横向 12 格、纵向每格 44px。
 * 这样换屏幕宽度时比例不变，不会出现"在 24 寸上调好、到笔记本上全挤在一起"。
 *
 * 布局只存本机（localStorage），是"这台电脑顺不顺手"的偏好，不是租户数据。
 */
export interface FreeItem {
  id: string
  x: number
  y: number
  w: number
  h: number
}

const COLS = 12
/** 最小行高：窗口太矮时退回它，页面改为滚动（旧行为） */
const ROW_MIN = 44
/** 行高上限：别让"只拖了 3 行"的板子把每行拉成一大块 */
const ROW_MAX = 120
/** 板子下方留白：主区 padding + 一点点呼吸 */
const BOARD_BOTTOM_GAP = 24
const MIN_W = 2
/** 最小 2 行：1 行只有 44px，卡内必然出滚动条，也和"缩放后比格子小"的观感对不上 */
const MIN_H = 2

const KEY = (name: string) => `fastapp.console.free.${name}`

function clampItem(it: FreeItem): FreeItem {
  const w = Math.min(COLS, Math.max(MIN_W, Math.round(it.w)))
  const h = Math.max(MIN_H, Math.round(it.h))
  const x = Math.min(COLS - w, Math.max(0, Math.round(it.x)))
  const y = Math.max(0, Math.round(it.y))
  return { ...it, x, y, w, h }
}

/** 两个格子在网格上是否重叠（不含 8px 视觉缝，格子本身不能压） */
function overlaps(a: FreeItem, b: FreeItem): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/** 离原位置最近的空位：同列优先，找不到就往下让，保证一定找得到 */
function nearestFreeSlot(it: FreeItem, placed: FreeItem[]): FreeItem {
  const bottom = placed.reduce((m, p) => Math.max(m, p.y + p.h), 0)
  let best: FreeItem | null = null
  let bestScore = Number.POSITIVE_INFINITY
  for (let y = 0; y <= bottom; y++) {
    for (let x = 0; x <= COLS - it.w; x++) {
      const cand = { ...it, x, y }
      if (placed.some((p) => overlaps(cand, p))) continue
      // 横向挪动代价 ×3：能往下让就别把卡片甩到屏幕另一边
      const score = Math.abs(x - it.x) * 3 + Math.abs(y - it.y)
      if (score < bestScore) {
        bestScore = score
        best = cand
      }
    }
  }
  return best ?? { ...it, x: 0, y: bottom }
}

/**
 * 落位修正：拖拽/缩放结束后跑一次，把重叠的卡推到最近的空位。
 * movedId 是刚操作的那张——它保持在松手的位置，被它压住的卡让位。
 */
function resolveLayout(items: FreeItem[], movedId?: string): FreeItem[] {
  const order = movedId
    ? [movedId, ...items.filter((i) => i.id !== movedId).map((i) => i.id)]
    : items.map((i) => i.id)
  const byId = new Map(items.map((i) => [i.id, i]))
  const placed: FreeItem[] = []
  const out = new Map<string, FreeItem>()
  for (const id of order) {
    const it = byId.get(id)
    if (!it) continue
    const cand = placed.some((p) => overlaps(it, p)) ? nearestFreeSlot(it, placed) : it
    placed.push(cand)
    out.set(id, cand)
  }
  return items.map((i) => out.get(i.id) ?? i)
}

export function useFreeBoard(name: string, defaults: FreeItem[]) {
  const [items, setItems] = useState<FreeItem[]>(defaults)
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY(name))
      if (!raw) return
      const saved = JSON.parse(raw) as FreeItem[]
      const ids = new Set(defaults.map((d) => d.id))
      const kept = saved.filter((s) => ids.has(s.id)).map(clampItem)
      const added = defaults.filter((d) => !kept.some((k) => k.id === d.id))
      // 旧布局可能本身就叠着，读进来先修一次，避免"一打开就是叠的"
      setItems(resolveLayout([...kept, ...added]))
    } catch {
      /* 坏了用默认 */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name])

  const persist = useCallback(
    (next: FreeItem[]) => {
      setItems(next)
      try {
        localStorage.setItem(KEY(name), JSON.stringify(next))
      } catch {
        /* 隐私模式写不进去 */
      }
    },
    [name],
  )

  const reset = useCallback(() => persist(defaults), [persist, defaults])

  /** 单张卡改位置/大小（拖动过程中高频调用，不写盘） */
  const update = useCallback((id: string, patch: Partial<FreeItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)))
  }, [])

  /** 提交：圆整 + 边界钳制 + 重叠落位修正（movedId 是刚操作的那张，它优先占位） */
  const commit = useCallback(
    (movedId?: string) => {
      setItems((prev) => {
        const next = resolveLayout(prev.map(clampItem), movedId)
        try {
          localStorage.setItem(KEY(name), JSON.stringify(next))
        } catch {
          /* ignore */
        }
        return next
      })
    },
    [name],
  )

  return { items, editing, setEditing, update, commit, reset, setItems: persist }
}

export default function FreeBoard({
  items,
  editing,
  render,
  labels,
  onUpdate,
  onCommit,
}: {
  items: FreeItem[]
  editing: boolean
  render: (id: string) => ReactNode
  labels: Record<string, string>
  onUpdate: (id: string, patch: Partial<FreeItem>) => void
  onCommit: (movedId?: string) => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)
  /**
   * 行高跟着窗口算，而不是死 44px。
   * 用户「编辑布局」保存的是行数（h），窗口一变大如果行高不变，
   * 卡片还是那么高、表格却还能显示更多行 —— 观感就是"排版没跟着窗口缩放"。
   * 这里按"板子顶边到视口底部"的可用高度反算行高，上下限兜住极端值。
   */
  const [rowH, setRowH] = useState(ROW_MIN)
  const [drag, setDrag] = useState<{ id: string; mode: 'move' | 'size'; sx: number; sy: number; it: FreeItem } | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  // 行高：板子顶边到视口底部的可用高度 ÷ 总行数，窗口 resize / 布局变化时重算
  const maxY = items.reduce((m, it) => Math.max(m, it.y + it.h), 6)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let raf = 0
    const measure = () => {
      raf = 0
      const rect = el.getBoundingClientRect()
      // editing 时底部多一条操作提示，留出来免得出现双滚动条
      const bottomGap = BOARD_BOTTOM_GAP + (editing ? 32 : 0)
      const avail = window.innerHeight - rect.top - bottomGap
      const next = Math.max(ROW_MIN, Math.min(ROW_MAX, Math.floor(avail / Math.max(1, maxY))))
      setRowH((prev) => (prev === next ? prev : next))
    }
    const schedule = () => {
      if (raf) return
      raf = window.requestAnimationFrame(measure)
    }
    schedule()
    window.addEventListener('resize', schedule)
    return () => {
      if (raf) window.cancelAnimationFrame(raf)
      window.removeEventListener('resize', schedule)
    }
  }, [maxY, editing])

  useEffect(() => {
    if (!drag) return
    const onMove = (e: PointerEvent) => {
      const colW = width / COLS
      if (!colW) return
      const dx = e.clientX - drag.sx
      const dy = e.clientY - drag.sy
      if (drag.mode === 'move') {
        // 移动中就把位置钳在容器里：右边界 = 12 列 - 自身宽，上边界 = 0
        const x = Math.min(COLS - drag.it.w, Math.max(0, drag.it.x + dx / colW))
        const y = Math.max(0, drag.it.y + dy / rowH)
        onUpdate(drag.id, { x, y })
      } else {
        // 缩放中钳住最小 2×2、右边界不出容器；不能把卡缩成 0 再"弹回去"
        const w = Math.min(COLS - drag.it.x, Math.max(MIN_W, drag.it.w + dx / colW))
        const h = Math.max(MIN_H, drag.it.h + dy / rowH)
        onUpdate(drag.id, { w, h })
      }
    }
    const onUp = () => {
      const movedId = drag.id
      setDrag(null)
      onCommit(movedId)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp, { once: true })
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [drag, width, rowH, onUpdate, onCommit])

  const colW = width / COLS

  return (
    <div
      className={`free${editing ? ' editing' : ''}`}
      ref={ref}
      style={{ height: maxY * rowH + (editing ? 24 : 8) }}
    >
      {items.map((it) => {
        const left = it.x * colW
        const top = it.y * rowH
        const w = it.w * colW
        const h = it.h * rowH
        return (
          <div
            key={it.id}
            className={`free-cell${drag?.id === it.id ? ' dragging' : ''}`}
            style={{
              left,
              top,
              width: Math.max(120, w - 8),
              height: Math.max(ROW_MIN * MIN_H, h - 8),
            }}
          >
            <div className="free-inner">{render(it.id)}</div>
            {editing ? (
              <>
                <div
                  className="free-grab"
                  title={`拖动「${labels[it.id] ?? it.id}」`}
                  onPointerDown={(e) => {
                    e.preventDefault()
                    setDrag({ id: it.id, mode: 'move', sx: e.clientX, sy: e.clientY, it })
                  }}
                >
                  <span>{labels[it.id] ?? it.id}</span>
                  <span className="free-hint">拖动移动 · 右下角改大小</span>
                </div>
                <div
                  className="free-resize"
                  title="拖我改大小"
                  onPointerDown={(e) => {
                    e.preventDefault()
                    setDrag({ id: it.id, mode: 'size', sx: e.clientX, sy: e.clientY, it })
                  }}
                />
              </>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
