import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { getPluginStatus, isDesktopApp, type PluginStatus } from '../lib/desktop'

/** 轮询间隔：徽标只是"最近有没有连上"的提示，10 秒足够，不必更密。 */
const POLL_MS = 5_000

/** 测试用：把过期阈值改短（localStorage 里写 qtna.plugin.staleSec=2 即 2 秒后变灰）。 */
const STALE_OVERRIDE_KEY = 'qtna.plugin.staleSec'

function readStaleOverride(): number | null {
  try {
    const raw = Number(localStorage.getItem(STALE_OVERRIDE_KEY))
    return Number.isFinite(raw) && raw > 0 ? raw : null
  } catch {
    return null
  }
}

/** 秒 → 人话 */
function agoText(sec: number): string {
  if (sec < 60) return `${Math.max(0, Math.round(sec))}s 前`
  if (sec < 3600) return `${Math.round(sec / 60)} 分钟前`
  return `${Math.round(sec / 3600)} 小时前`
}

function pluginLabel(plugin: PluginStatus['plugin']): string {
  if (plugin === 'lr') return 'LR'
  if (plugin === 'ps') return 'PS'
  return 'PS/LR'
}

/**
 * 工作台右上角的「PS / LR 已连接」小徽标。
 *
 * 为什么放这里而不是设置页：用户反馈「客户修了半天才发现根本没连上」——
 * 连没连必须在最常看的首页一眼可见。判断口径与 Rust 桥一致：
 * 最近 5 分钟内有插件调用 = 已连接；没调用过 / 超时 = 未连接（灰）。
 */
export function PluginBadge() {
  const location = useLocation()
  const [status, setStatus] = useState<PluginStatus | null>(null)
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLSpanElement | null>(null)

  const onDashboard = location.pathname === '/'

  useEffect(() => {
    if (!onDashboard || !isDesktopApp()) return
    let alive = true
    const tick = () => {
      void getPluginStatus().then((next) => {
        if (alive) setStatus(next)
      })
    }
    tick()
    const timer = window.setInterval(tick, POLL_MS)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [onDashboard])

  // 点外面收起说明气泡
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open])

  // 只在工作台显示；浏览器预览里 Rust 桥不存在，状态视为未连接。
  if (!onDashboard) return null

  const override = readStaleOverride()
  const staleSec = override ?? status?.staleSec ?? 300
  const ago = status?.lastSeenAgoSec ?? null
  const connected = Boolean(status && status.port != null && ago != null && ago <= staleSec)
  const label = pluginLabel(status?.plugin ?? null)
  const text = connected ? `${label} 已连接 · ${agoText(ago as number)}` : '未连接'
  const title = connected
    ? `${label} 插件最近一次调用：${agoText(ago as number)}（超过 ${Math.round(staleSec / 60)} 分钟无调用会变灰）`
    : '最近没有收到 PS / LR 插件的调用。插件需要管理员在桌面端同时打开；调一次就会亮起来。'

  return (
    <span className="plugin-badge-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`plugin-badge ${connected ? 'ok' : ''}`}
        data-ui="plugin-badge"
        data-state={connected ? 'ok' : 'off'}
        title={title}
        aria-label={`PS / LR 插件状态：${text}。点击查看说明`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="dot" aria-hidden="true" />
        <span className="pb-text">{text}</span>
      </button>
      {open && (
        <span className="plugin-pop" role="status">
          {connected
            ? `${label} 插件刚刚还在调用本机桥（${agoText(ago as number)}）。窗口关掉或不操作超过 5 分钟，圆点会变灰。`
            : '还没有收到 PS / LR 插件的调用。请确认：插件已装到对应软件、管理员（桌面端）开着、两边同时打开。随便跑一次「读取订单」就会亮。'}
        </span>
      )}
    </span>
  )
}
