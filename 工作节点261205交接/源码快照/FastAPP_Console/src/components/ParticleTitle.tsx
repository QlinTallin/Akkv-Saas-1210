/**
 * 粒子店名：把「两小只摄影」渲染到离屏 canvas，取像素点当粒子目标，
 * 粒子从随机位置飞入拼成文字，之后用缓慢噪声做轻微扰动（常驻呼吸），
 * 鼠标靠近时被轻轻推开。
 *
 * 0.5.3 变化：
 *   - 粒子数上限 1200 → 3000（采样步长 4px → 3px，画布面积过大时退回 4px 自适应）；
 *   - 全彩色：五个调色板颜色（樱绯/靛蓝/松绿/琥珀/补色）+ 每颗粒子 ±6° 色相漂移；
 *   - 掉帧兜底：实测 fps < 55 时优先把 devicePixelRatio 从 2 降到 1.5（再降到 1），
 *     而不是砍粒子数 —— 画质换不来流畅度时才牺牲清晰度。
 *
 * 没用任何第三方库（tsparticles 之类）。渲染按颜色分桶：每帧只改 30 次 fillStyle，
 * 不是每颗粒子改一次，3000 颗 fillRect 对 WebView2 仍在预算内。
 *
 * 几个必须守住的约束：
 *   - 粒子数 ≤ 3000；devicePixelRatio 上限 2（掉帧时 1.5 / 1）；
 *   - document.hidden 时停掉 rAF（最小化/切后台不烧 CPU）；
 *   - prefers-reduced-motion 时只画一次静态文字，不跑动画；
 *   - 深色主题由 CSS 变量 --primary 切换（静态降级文字直接用它）。
 *
 * 0.6.3：标题文字、配色、粒子数量可以在「设置 → 我的设置 → 首页粒子」里改，
 *   存 user_prefs.particle = { text, colors: 'rainbow' | 'primary' | 'mono', count }；
 *   组件自己订阅 prefs（setPref 后立即重渲染），也允许用 props 覆盖（设置页实时预览）。
 *
 * 实测入口（验收脚本用）：canvas 上挂着
 *   data-mode="particles" | "static"、data-particles="3000"、data-colors="35"、
 *   data-fps="59.8"、data-dpr="2"、data-tone="rainbow|primary|mono"。
 */
import { useEffect, useRef } from 'react'
import type { ParticleMode, ParticlePrefs } from '../api'
import { usePrefs } from '../lib/prefs'

/** 粒子数上限：验收写死 ≤3000 */
const MAX_PARTICLES = 3000
/** 默认采样步长：每 3px 取一个点（验收要求 4px → 3px） */
const SAMPLE_STEP = 3
/** 画布面积超过这个值（超宽屏 + 高 hero）时退回 4px，控制采样成本 */
const BIG_AREA = 1_200_000
/** 调色板：樱绯 / 靛蓝 / 松绿 / 琥珀 / 补色（0.5.3 全彩色） */
const PALETTE = ['#C84B70', '#4E5D94', '#26936A', '#C78124', '#8BA0E6'] // token-exempt: canvas 粒子调色板（规范 §1 全彩粒子），canvas API 不能用 CSS var
/** 每个调色板颜色生成 7 个 ±6° 色相变体，用于"轻微色相漂移" */
const HUE_VARIANTS = 7
/** 掉帧阈值：低于它就先降 DPR */
const LOW_FPS = 55

type Particle = {
  x: number
  y: number
  /** 目标点（字形上的采样点） */
  tx: number
  ty: number
  vx: number
  vy: number
  /** 每个粒子一个相位，呼吸/扰动不同步才像"活的" */
  seed: number
  size: number
  alpha: number
  /** 调色板变体下标（0–34），渲染时同色分桶 */
  bucket: number
}

function fontOf(size: number): string {
  return `900 ${size}px "Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", ui-sans-serif, system-ui, sans-serif`
}

/** 逐字画：CJK 字宽=字号，字距自己加，居中才准（canvas 的 letterSpacing 兼容性不稳） */
function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  width: number,
  height: number,
  size: number,
  color: string,
): void {
  const chars = Array.from(text)
  const gap = Math.round(size * 0.12)
  const total = chars.length * size + (chars.length - 1) * gap
  const baseline = height / 2 + size * 0.02
  ctx.save()
  ctx.fillStyle = color
  ctx.font = fontOf(size)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (let i = 0; i < chars.length; i++) {
    const cx = (width - total) / 2 + size / 2 + i * (size + gap)
    ctx.fillText(chars[i], cx, baseline)
  }
  ctx.restore()
}

/** #rrggbb → {h,s,l}（0–360 / 0–100 / 0–100） */
function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return { h: 0, s: 0, l: 50 }
  const n = parseInt(m[1], 16)
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  let h = 0
  let s = 0
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
  }
  return { h, s: s * 100, l: l * 100 }
}

function hslToHex(h: number, s: number, l: number): string {
  const hh = ((h % 360) + 360) % 360
  const ss = Math.min(100, Math.max(0, s)) / 100
  const ll = Math.min(100, Math.max(0, l)) / 100
  const c = (1 - Math.abs(2 * ll - 1)) * ss
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1))
  const m = ll - c / 2
  let rgb: [number, number, number]
  if (hh < 60) rgb = [c, x, 0]
  else if (hh < 120) rgb = [x, c, 0]
  else if (hh < 180) rgb = [0, c, x]
  else if (hh < 240) rgb = [0, x, c]
  else if (hh < 300) rgb = [x, 0, c]
  else rgb = [c, 0, x]
  const to = (v: number): string =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${to(rgb[0])}${to(rgb[1])}${to(rgb[2])}`
}

/** 全彩调色板：5×7 个颜色，每个基础色 ±6° 均匀漂移 */
const RAINBOW_BUCKETS: string[] = (() => {
  const out: string[] = []
  for (const hex of PALETTE) {
    const { h, s, l } = hexToHsl(hex)
    for (let i = 0; i < HUE_VARIANTS; i++) {
      const shift = -6 + (12 * i) / (HUE_VARIANTS - 1)
      out.push(hslToHex(h + shift, s, l))
    }
  }
  return out
})()

const DEFAULT_TEXT = '两小只摄影'
const MAX_TEXT_CHARS = 12
const COUNT_MIN = 300
const COUNT_MAX = MAX_PARTICLES

function clampCount(n: number): number {
  return Math.max(COUNT_MIN, Math.min(COUNT_MAX, Math.round(n)))
}

export default function ParticleTitle({
  text,
  colors,
  count,
  className,
}: {
  /** 默认文字（设置页的预览会显式传入；工作台不传则读 prefs） */
  text?: string
  /** 配色：rainbow 全彩色 / primary 单色（主色）/ mono 黑白 */
  colors?: ParticleMode
  /** 粒子数量 300–3000 */
  count?: number
  className?: string
} = {}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  // 设置页改完立刻生效：prefs 变化会重渲染，effect 依赖跟着重算。
  const { prefs } = usePrefs()
  const saved = (prefs.particle ?? {}) as ParticlePrefs
  const title = Array.from(text ?? saved.text ?? DEFAULT_TEXT).slice(0, MAX_TEXT_CHARS).join('').trim() || DEFAULT_TEXT
  const mode: ParticleMode = colors ?? saved.colors ?? 'rainbow'
  const maxParticles = clampCount(count ?? saved.count ?? COUNT_MAX)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)')
    let reduced = mqReduce.matches
    let width = 0
    let height = 0
    let fontSize = 96
    let dpr = Math.min(2, window.devicePixelRatio || 1)
    let particles: Particle[] = []
    /** 按颜色分桶，渲染时每组只设一次 fillStyle */
    let buckets: Particle[][] = []
    let raf = 0
    let running = false
    let destroyed = false
    let color = '#a94e66' // token-exempt: --primary 读取失败时的兜底（Canvas 需要具体色值）
    let inkColor = '#1b2130' // token-exempt: --ink 读取失败时的兜底（Canvas 需要具体色值）
    /** 当前配色下实际用的调色板（桶下标 → 颜色） */
    let palette: string[] = RAINBOW_BUCKETS
    let lastTs = 0
    let fpsAt = 0
    let frames = 0
    /** 连续低帧计数：2 次采样 < 55fps 才降档，避免偶发卡顿误判 */
    let lowFpsRuns = 0

    const pointer = { x: -9999, y: -9999, active: false }

    const readColor = (): void => {
      const v = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
      if (v) color = v
      const ink = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim()
      if (ink) inkColor = ink
    }

    /** 按配色模式决定调色板：全彩色固定 35 色；单色/黑白都只有一种颜色（靠大小与透明度做层次） */
    const buildPalette = (): void => {
      readColor()
      if (mode === 'rainbow') palette = RAINBOW_BUCKETS
      else if (mode === 'primary') palette = [color]
      else palette = [inkColor]
    }

    /** 主题切换后重新分桶（单色/黑白要跟着 --primary/--ink 变，全彩色不变但也无副作用） */
    const reassignBuckets = (): void => {
      for (const p of particles) p.bucket = Math.floor(Math.random() * palette.length)
      makeBuckets()
      canvas.dataset.colors = String(palette.length)
    }

    const drawStatic = (): void => {
      ctx.clearRect(0, 0, width, height)
      drawText(ctx, title, width, height, fontSize, mode === 'mono' ? inkColor : color)
      canvas.dataset.mode = 'static'
    }

    const makeBuckets = (): void => {
      buckets = palette.map(() => [])
      for (const p of particles) buckets[p.bucket].push(p)
    }

    /** 重算尺寸 / 采样 / 目标点；粒子位置尽量沿用（窗口缩放时不要重新飞一遍） */
    const build = (): void => {
      const rect = canvas.getBoundingClientRect()
      width = Math.max(320, Math.round(rect.width) || 320)
      height = Math.max(120, Math.round(rect.height) || 150)
      // 字号跟着 hero 高度和可用宽度走：大屏字更大，窄屏不裁字
      fontSize = Math.max(
        40,
        Math.min(150, Math.floor(Math.min(height * 0.78, (width * 0.92) / Math.max(1, title.length)))),
      )
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      canvas.dataset.dpr = String(dpr)

      // 离屏画白字 -> 取 alpha 当"这里有没有笔画"
      const off = document.createElement('canvas')
      off.width = width
      off.height = height
      const octx = off.getContext('2d')
      if (!octx) return
      drawText(octx, title, width, height, fontSize, '#fff') // token-exempt: 离屏遮罩用纯白取 alpha，非 UI 颜色
      const data = octx.getImageData(0, 0, width, height).data
      const step = width * height > BIG_AREA ? 4 : SAMPLE_STEP
      const points: { x: number; y: number }[] = []
      for (let y = 0; y < height; y += step) {
        for (let x = 0; x < width; x += step) {
          if (data[(y * width + x) * 4 + 3] > 128) {
            points.push({ x: x + step / 2, y: y + step / 2 })
          }
        }
      }

      // 超出用户设定数量时均匀抽稀：按顺序等距取，密度一致且保留边缘
      let targets = points
      if (points.length > maxParticles) {
        targets = []
        const stride = points.length / maxParticles
        for (let i = 0; i < maxParticles; i++) targets.push(points[Math.floor(i * stride)])
      }

      const prev = particles
      particles = targets.map((p, i) => {
        const old = prev[i]
        return {
          tx: p.x,
          ty: p.y,
          x: old ? old.x : Math.random() * width,
          // 从画面上下方随机飞入，有"聚拢"的感觉
          y: old ? old.y : height / 2 + (Math.random() - 0.5) * height * 1.8,
          vx: 0,
          vy: 0,
          seed: Math.random() * Math.PI * 2,
          size: 1.9 + Math.random() * 1.0,
          alpha: 0.7 + Math.random() * 0.3,
          bucket: Math.floor(Math.random() * palette.length),
        }
      })
      makeBuckets()
      canvas.dataset.particles = String(particles.length)
      canvas.dataset.colors = String(palette.length)
      canvas.dataset.tone = mode
    }

    const frame = (ts: number): void => {
      if (destroyed) return
      raf = window.requestAnimationFrame(frame)
      // 归一化成"每 16.7ms 一帧"的步长，掉帧时动画不突然变慢/变快
      const dt = lastTs ? Math.min(3, (ts - lastTs) / 16.667) : 1
      lastTs = ts

      // 每 500ms 统计一次实测帧率，写回 dataset 供验收脚本读取
      if (!fpsAt) {
        fpsAt = ts
        frames = 0
      }
      frames += 1
      const elapsed = ts - fpsAt
      if (elapsed >= 500) {
        const fps = (frames * 1000) / elapsed
        canvas.dataset.fps = fps.toFixed(1)
        fpsAt = ts
        frames = 0
        // 掉帧兜底：优先降 DPR（2 → 1.5 → 1），不砍粒子数
        if (fps < LOW_FPS && !reduced) {
          lowFpsRuns += 1
          if (lowFpsRuns >= 2) {
            lowFpsRuns = 0
            if (dpr > 1.5) {
              dpr = 1.5
              build()
            } else if (dpr > 1) {
              dpr = 1
              build()
            }
          }
        } else {
          lowFpsRuns = 0
        }
      }

      ctx.clearRect(0, 0, width, height)
      const t = ts * 0.001
      for (let b = 0; b < buckets.length; b++) {
        const group = buckets[b]
        if (!group.length) continue
        ctx.fillStyle = palette[b]
        for (let i = 0; i < group.length; i++) {
          const p = group[i]
          // 呼吸：目标点始终有 ±1.2px 的缓慢漂移，静止时也不是"死"的
          const bx = p.tx + Math.sin(t * 0.85 + p.seed * 6.283) * 1.2
          const by = p.ty + Math.cos(t * 0.7 + p.seed * 5.13) * 1.2
          let ax = (bx - p.x) * 0.075
          let ay = (by - p.y) * 0.075
          if (pointer.active) {
            const dx = p.x - pointer.x
            const dy = p.y - pointer.y
            const d2 = dx * dx + dy * dy
            const R = 58
            if (d2 < R * R) {
              const d = Math.sqrt(d2) || 1
              const f = (1 - d / R) ** 2 * 3.4
              ax += (dx / d) * f
              ay += (dy / d) * f
            }
          }
          p.vx = (p.vx + ax) * 0.88
          p.vy = (p.vy + ay) * 0.88
          p.x += p.vx * dt
          p.y += p.vy * dt
          ctx.globalAlpha = p.alpha
          ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size)
        }
      }
      ctx.globalAlpha = 1
    }

    const start = (): void => {
      if (running || reduced || destroyed) return
      running = true
      lastTs = 0
      fpsAt = 0
      frames = 0
      canvas.dataset.mode = 'particles'
      raf = window.requestAnimationFrame(frame)
    }

    const stop = (): void => {
      running = false
      if (raf) window.cancelAnimationFrame(raf)
      raf = 0
    }

    const layout = (): void => {
      build()
      if (reduced) drawStatic()
    }

    buildPalette()
    layout()
    if (!reduced) start()

    const ro = new ResizeObserver(() => layout())
    ro.observe(canvas)

    const onVisibility = (): void => {
      if (document.hidden) stop()
      else start()
    }
    document.addEventListener('visibilitychange', onVisibility)

    const onReduceChange = (): void => {
      reduced = mqReduce.matches
      stop()
      if (reduced) drawStatic()
      else start()
    }
    mqReduce.addEventListener('change', onReduceChange)

    // 切深色主题时 --primary 可能变，静态文字要重画一次（彩色粒子是固定调色板，不受主题影响）
    const mo = new MutationObserver(() => {
      buildPalette()
      reassignBuckets()
      if (reduced) drawStatic()
    })
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-minimal', 'data-backdrop'],
    })

    const onMove = (e: PointerEvent): void => {
      const r = canvas.getBoundingClientRect()
      pointer.x = e.clientX - r.left
      pointer.y = e.clientY - r.top
      pointer.active = pointer.x >= 0 && pointer.x <= r.width && pointer.y >= 0 && pointer.y <= r.height
    }
    const onLeave = (): void => {
      pointer.active = false
    }
    canvas.addEventListener('pointermove', onMove)
    canvas.addEventListener('pointerleave', onLeave)

    return () => {
      destroyed = true
      stop()
      ro.disconnect()
      mo.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      mqReduce.removeEventListener('change', onReduceChange)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerleave', onLeave)
    }
  }, [title, mode, maxParticles])

  return (
    <h1 className={className ? `hero-title ${className}` : 'hero-title'} aria-label={title}>
      <canvas ref={canvasRef} className="hero-canvas" aria-hidden="true" data-mode="particles" data-tone={mode} />
    </h1>
  )
}
