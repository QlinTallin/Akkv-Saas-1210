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
const ROW = 44
const MIN_W = 2
const MIN_H = 1

const KEY = (name: string) => `fastapp.console.free.${name}`

function clampItem(it: FreeItem): FreeItem {
  const w = Math.min(COLS, Math.max(MIN_W, Math.round(it.w)))
  const h = Math.max(MIN_H, Math.round(it.h))
  const x = Math.min(COLS - w, Math.max(0, Math.round(it.x)))
  const y = Math.max(0, Math.round(it.y))
  return { ...it, x, y, w, h }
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
      setItems([...kept, ...added])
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

  const commit = useCallback(() => {
    setItems((prev) => {
      const next = prev.map(clampItem)
      try {
        localStorage.setItem(KEY(name), JSON.stringify(next))
      } catch {
        /* ignore */
      }
      return next
    })
  }, [name])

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
  onCommit: () => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)
  const [drag, setDrag] = useState<{ id: string; mode: 'move' | 'size'; sx: number; sy: number; it: FreeItem } | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (!drag) return
    const onMove = (e: PointerEvent) => {
      const colW = width / COLS
      const dx = e.clientX - drag.sx
      const dy = e.clientY - drag.sy
      if (drag.mode === 'move') {
        onUpdate(drag.id, { x: drag.it.x + dx / colW, y: drag.it.y + dy / ROW })
      } else {
        onUpdate(drag.id, { w: drag.it.w + dx / colW, h: drag.it.h + dy / ROW })
      }
    }
    const onUp = () => {
      setDrag(null)
      onCommit()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp, { once: true })
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [drag, width, onUpdate, onCommit])

  const maxY = items.reduce((m, it) => Math.max(m, it.y + it.h), 6)
  const colW = width / COLS

  return (
    <div
      className={`free${editing ? ' editing' : ''}`}
      ref={ref}
      style={{ height: maxY * ROW + (editing ? 24 : 8) }}
    >
      {items.map((it) => {
        const left = it.x * colW
        const top = it.y * ROW
        const w = it.w * colW
        const h = it.h * ROW
        return (
          <div
            key={it.id}
            className={`free-cell${drag?.id === it.id ? ' dragging' : ''}`}
            style={{
              left,
              top,
              width: Math.max(120, w - 8),
              height: Math.max(ROW * MIN_H, h - 8),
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
