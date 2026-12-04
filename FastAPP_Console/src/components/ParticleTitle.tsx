/**
 * 粒子店名：把「两小只摄影」渲染到离屏 canvas，取像素点当粒子目标，
 * 粒子从随机位置飞入拼成文字，之后用缓慢噪声做轻微扰动（常驻呼吸），
 * 鼠标靠近时被轻轻推开。
 *
 * 没用任何第三方库（tsparticles 之类）：一次 4px 采样后的点数在 1000 上下，
 * 每帧 1200 个 fillRect 对 WebView2 是小开销，比引一个 100KB 的粒子引擎划算。
 *
 * 几个必须守住的约束（性能红线见验收）：
 *   - 粒子数 ≤ 1200（采样超出时均匀降采样，不丢字形边缘）；
 *   - devicePixelRatio 上限 2：高分屏 3x 时画 1800×390 会让 fillRect 变贵；
 *   - document.hidden 时停掉 rAF（最小化/切后台不烧 CPU）；
 *   - prefers-reduced-motion 时只画一次静态文字，不跑动画；
 *   - 颜色每次从 CSS 变量 --primary 取，切深色主题时 MutationObserver 重取。
 *
 * 实测入口（验收脚本用）：canvas 上挂着
 *   data-mode="particles" | "static"、data-particles="1200"、data-fps="59.8"。
 */
import { useEffect, useRef } from 'react'

/** 粒子数上限：验收写死 ≤1200 */
const MAX_PARTICLES = 1200
/** 采样步长：每 4px 取一个点（验收写死 4px） */
const SAMPLE_STEP = 4
/** canvas 的 CSS 高度（px），像素比按它算；整块 hero 连同副标题控制在 160px 内 */
const CANVAS_HEIGHT = 130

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

export default function ParticleTitle({ text }: { text: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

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
    let particles: Particle[] = []
    let raf = 0
    let running = false
    let destroyed = false
    let color = '#a94e66'
    let lastTs = 0
    let fpsAt = 0
    let frames = 0

    const pointer = { x: -9999, y: -9999, active: false }

    const readColor = (): void => {
      const v = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
      if (v) color = v
    }

    const drawStatic = (): void => {
      ctx.clearRect(0, 0, width, height)
      drawText(ctx, text, width, height, fontSize, color)
      canvas.dataset.mode = 'static'
    }

    /** 重算尺寸 / 采样 / 目标点；粒子位置尽量沿用（窗口缩放时不要重新飞一遍） */
    const build = (): void => {
      const rect = canvas.getBoundingClientRect()
      width = Math.max(320, Math.round(rect.width) || 320)
      height = Math.max(110, Math.round(rect.height) || CANVAS_HEIGHT)
      // 5 个字 118px 时总宽约 646px；窄容器按比例缩，保证不裁字
      fontSize = Math.max(40, Math.min(118, Math.floor((width * 0.92) / Math.max(1, text.length))))
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      // 离屏画白字 -> 取 alpha 当"这里有没有笔画"
      const off = document.createElement('canvas')
      off.width = width
      off.height = height
      const octx = off.getContext('2d')
      if (!octx) return
      drawText(octx, text, width, height, fontSize, '#fff')
      const data = octx.getImageData(0, 0, width, height).data
      const points: { x: number; y: number }[] = []
      for (let y = 0; y < height; y += SAMPLE_STEP) {
        for (let x = 0; x < width; x += SAMPLE_STEP) {
          if (data[(y * width + x) * 4 + 3] > 128) {
            points.push({ x: x + SAMPLE_STEP / 2, y: y + SAMPLE_STEP / 2 })
          }
        }
      }

      // 超出上限时均匀抽稀：按顺序等距取，密度一致且保留边缘
      let targets = points
      if (points.length > MAX_PARTICLES) {
        targets = []
        const stride = points.length / MAX_PARTICLES
        for (let i = 0; i < MAX_PARTICLES; i++) targets.push(points[Math.floor(i * stride)])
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
          size: 1.2 + Math.random() * 1.1,
          alpha: 0.5 + Math.random() * 0.45,
        }
      })
      canvas.dataset.particles = String(particles.length)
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
        canvas.dataset.fps = ((frames * 1000) / elapsed).toFixed(1)
        fpsAt = ts
        frames = 0
      }

      ctx.clearRect(0, 0, width, height)
      ctx.fillStyle = color
      const t = ts * 0.001
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i]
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

    readColor()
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

    // 切深色主题 / 极简模式时 --primary 可能变，重取颜色（静态模式要重画一次）
    const mo = new MutationObserver(() => {
      readColor()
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
  }, [text])

  return (
    <h1 className="hero-title" aria-label={text}>
      <canvas ref={canvasRef} className="hero-canvas" aria-hidden="true" data-mode="particles" />
    </h1>
  )
}
