/**
 * 设置页预览入口（只用于 0.5.1 的截图与 WCAG 对比度实测，不打包进桌面端）。
 *
 * 用法：
 *   node node_modules/vite/bin/vite.js --port 5199 --strictPort
 *   http://127.0.0.1:5199/preview.html?theme=light&glass=1&minimal=0
 *   http://127.0.0.1:5199/preview.html?theme=dark&glass=1&minimal=1&report=1
 *
 * 做了三件事：
 *   1. 用 MemoryRouter + AuthProvider 把「设置」页单独挂起来，fetch 打桩成本地假数据；
 *   2. 用 canvas 生成一张渐变"壁纸"，走真实的 putBackdropFile，让玻璃/极简模式真的叠在图上；
 *   3. report=1 时在页面里插一组「对比度探针」（field-hint / page-sub / table th 等），
 *      读它们的 computed color 与逐层合成后的背景色，把 JSON 写进 <title>，
 *      交给 scripts/contrast-check.mjs 用 WCAG 公式算对比度。
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import './styles.css'
import './styles-backdrop.css'
import { AuthProvider } from './auth'
import AppSettings from './pages/AppSettings'
import { Backdrop, putBackdropFile } from './components/Backdrop'

const q = new URLSearchParams(location.search)
const GLASS = q.get('glass') !== '0'
const MINIMAL = q.get('minimal') === '1'
const REPORT = q.get('report') === '1'

// ── 1. fetch 打桩：只拦截后台 /api，其它请求（模块、CSS）照常走 ─────────────
const realFetch = window.fetch.bind(window)
function json(data: unknown): Response {
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

const FAKE_SETTINGS = {
  businessHours: {
    opensAt: '09:00',
    closesAt: '19:00',
    defaultDurationMin: 120,
    defaultBufferMin: 15,
    minSellableMin: 30,
    closedWeekdays: [1],
  },
  payment: { depositRate: 0.3, minDepositCents: 0, onlineEnabled: true },
  policies: {
    studioName: '两小只摄影',
    tagline: '记录两个人的样子',
    phone: '13800000000',
    studioIntro: '我们是一间只有两个人的小工作室，只拍真的。',
    notice: '拍摄前 48 小时改期免费；当天改期收 30% 档期占用费。',
    notifyRetouch: '1',
    notifyDeliver: '1',
  },
}

window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
  let path = raw
  try {
    path = new URL(raw, location.origin).pathname
  } catch {
    /* keep raw */
  }
  const method = (init?.method ?? 'GET').toUpperCase()
  if (path === '/api/me') {
    return Promise.resolve(
      json({ id: 'preview', nickname: '店长', phone: '13800000000', role: 'admin' }),
    )
  }
  if (path === '/api/admin/prefs') {
    return Promise.resolve(
      method === 'PUT' ? json({ ok: true }) : json({ payload: { minimalCards: MINIMAL } }),
    )
  }
  if (path === '/api/admin/settings') {
    return Promise.resolve(json(FAKE_SETTINGS))
  }
  if (path.startsWith('/api/admin/schedule-templates')) {
    return Promise.resolve(json([]))
  }
  if (path.startsWith('/api/admin/backup/export')) {
    return Promise.resolve(new Response('{"tables":[]}', { status: 200 }))
  }
  return realFetch(input as RequestInfo, init)
}

// ── 2. 生成一张"壁纸"（渐变 + 两团柔光），让玻璃真的压在图上面 ─────────────
type RGB = [number, number, number]

function makeWallpaper(): Promise<File> {
  const W = 1600
  const H = 1000
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const g = canvas.getContext('2d')
  if (!g) return Promise.reject(new Error('no 2d context'))
  const grad = g.createLinearGradient(0, 0, W, H)
  grad.addColorStop(0, '#66798f')
  grad.addColorStop(0.42, '#46586e')
  grad.addColorStop(0.72, '#2f3b4c')
  grad.addColorStop(1, '#1c232d')
  g.fillStyle = grad
  g.fillRect(0, 0, W, H)
  const blobs: [number, number, number, number, string][] = [
    [0.28, 0.22, 520, 0.55, 'rgba(255, 236, 214, 0.35)'],
    [0.78, 0.68, 620, 0.4, 'rgba(140, 190, 255, 0.28)'],
    [0.55, 0.4, 380, 0.3, 'rgba(255, 170, 190, 0.2)'],
  ]
  for (const [cx, cy, r, a, color] of blobs) {
    const rg = g.createRadialGradient(cx * W, cy * H, 0, cx * W, cy * H, r)
    rg.addColorStop(0, color)
    rg.addColorStop(1, 'rgba(0, 0, 0, 0)')
    g.globalAlpha = a
    g.fillStyle = rg
    g.fillRect(0, 0, W, H)
  }
  g.globalAlpha = 1

  // 壁纸平均色：探针合成背景时作为最底层（scrim 之下的照片平均亮度）
  const small = document.createElement('canvas')
  small.width = 1
  small.height = 1
  const sctx = small.getContext('2d')
  if (sctx) {
    sctx.drawImage(canvas, 0, 0, 1, 1)
    const px = sctx.getImageData(0, 0, 1, 1).data
    ;(window as unknown as { __WP_AVG__: RGB }).__WP_AVG__ = [px[0], px[1], px[2]]
  }

  return new Promise<File>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('toBlob failed'))
        return
      }
      resolve(new File([blob], 'preview-wallpaper.png', { type: 'image/png' }))
    }, 'image/png')
  })
}

// ── 3. 对比度探针：覆盖验收点名的几个次要文字类 + 正文样本 ──────────────────
function ContrastProbe() {
  return (
    <div
      className="contrast-probe"
      aria-hidden="true"
      style={{ position: 'absolute', left: '-99999px', top: 0, width: 1200 }}
    >
      <section className="settings-section">
        <header className="settings-section-head">
          <h2>正文样本（分区标题）</h2>
          <p>分区说明（page-sub 同款 12px 灰）</p>
        </header>
        <dl className="settings-rows">
          <div className="settings-row">
            <dt>正文样本（行标签）</dt>
            <dd>
              <span className="field-hint">field-hint 次要文字</span>
              <span className="stat-hint">stat-hint 次要文字</span>
              <span className="card-sub">card-sub 次要文字</span>
              <span className="text-muted-foreground">text-muted-foreground 次要文字</span>
            </dd>
          </div>
          <div className="settings-row is-block">
            <dt>表格表头样本</dt>
            <dd>
              <table className="table">
                <thead>
                  <tr>
                    <th>表头 th 文字</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>单元格正文</td>
                  </tr>
                </tbody>
              </table>
              <p className="page-sub">page-sub 次要文字</p>
            </dd>
          </div>
        </dl>
      </section>
    </div>
  )
}

// ── 4. 页面骨架：照 Shell 的结构摆（侧栏 / 顶栏 / 主区），不引路由 ─────────
const NAV_GROUPS: { title: string; items: { label: string; active?: boolean }[] }[] = [
  {
    title: '每天要做',
    items: [{ label: '工作台' }, { label: '订单管理' }, { label: '拍摄排期' }],
  },
  {
    title: '客户看到的',
    items: [{ label: '套餐与价格' }, { label: '小程序内容' }, { label: '客片管理' }],
  },
  {
    title: '经营与设置',
    items: [{ label: '数据看板' }, { label: '设置', active: true }],
  },
]

function Preview() {
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">两</span>
          <div className="brand-text">
            <b>两小只摄影</b>
            <small>工作室后台</small>
          </div>
        </div>
        <div className="store-line">当前门店 · 默认门店</div>
        <nav className="nav">
          {NAV_GROUPS.map((g) => (
            <div className="nav-group" key={g.title}>
              <div className="nav-title">{g.title}</div>
              {g.items.map((i) => (
                <span key={i.label} className={`nav-item${i.active ? ' active' : ''}`}>
                  {i.label}
                </span>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <div className="main-wrap">
        <header className="topbar">
          <div className="topbar-title">设置</div>
          <div className="topbar-right">
            <span className="who">店长</span>
          </div>
        </header>
        <main className="main">
          <AppSettings />
          {REPORT ? <ContrastProbe /> : null}
        </main>
      </div>
    </div>
  )
}

// ── 5. 对比度取样：computed color + 逐层合成背景，结果写进 <title> ───────────
function parseColor(css: string): [number, number, number, number] {
  const m = /rgba?\(([^)]+)\)/.exec(css)
  if (!m) return [0, 0, 0, 0]
  const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number)
  return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1]
}

function over(base: RGB, top: [number, number, number, number]): RGB {
  const a = top[3]
  return [
    top[0] * a + base[0] * (1 - a),
    top[1] * a + base[1] * (1 - a),
    top[2] * a + base[2] * (1 - a),
  ]
}

/** 合成一个元素实际落在什么颜色上：壁纸平均色 → scrim → 祖先逐层 background ── */
function compositeBg(el: Element): RGB {
  const root = document.documentElement
  const rs = getComputedStyle(root)
  const backdropOn = root.dataset.backdrop === 'on'
  const dark = root.dataset.theme === 'dark'
  let base: RGB = backdropOn
    ? ((window as unknown as { __WP_AVG__?: RGB }).__WP_AVG__ ?? [60, 70, 84])
    : [255, 255, 255]
  if (backdropOn) {
    const dim = Number(rs.getPropertyValue('--bd-dim').trim()) || 0
    const scrim: [number, number, number, number] = dark
      ? [0, 0, 0, Math.min(1, Math.max(0, dim))]
      : [244, 246, 251, Math.min(1, Math.max(0, dim))]
    base = over(base, scrim)
  }
  const chain: Element[] = []
  for (let n: Element | null = el; n && n !== root; n = n.parentElement) chain.push(n)
  chain.reverse()
  for (const n of chain) {
    const bg = parseColor(getComputedStyle(n).backgroundColor)
    if (bg[3] > 0) base = over(base, bg)
  }
  return base
}

const PROBES: { key: string; kind: 'body' | 'muted'; sel: string }[] = [
  { key: '正文·分区标题', kind: 'body', sel: '.contrast-probe .settings-section-head h2' },
  { key: '正文·行标签', kind: 'body', sel: '.contrast-probe .settings-row > dt' },
  { key: '次要·field-hint', kind: 'muted', sel: '.contrast-probe .field-hint' },
  { key: '次要·page-sub', kind: 'muted', sel: '.contrast-probe .page-sub' },
  { key: '次要·text-muted-foreground', kind: 'muted', sel: '.contrast-probe .text-muted-foreground' },
  { key: '次要·stat-hint', kind: 'muted', sel: '.contrast-probe .stat-hint' },
  { key: '次要·card-sub', kind: 'muted', sel: '.contrast-probe .card-sub' },
  { key: '次要·table th', kind: 'muted', sel: '.contrast-probe .table th' },
]

function hex(c: RGB): string {
  return (
    '#' +
    c
      .slice(0, 3)
      .map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0'))
      .join('')
  )
}

function measure(): void {
  const rows = PROBES.map((p) => {
    const el = document.querySelector(p.sel)
    if (!el) return { key: p.key, kind: p.kind, error: '元素不存在' }
    const color = parseColor(getComputedStyle(el).color)
    const bg = compositeBg(el)
    return { key: p.key, kind: p.kind, text: hex([color[0], color[1], color[2]]), textAlpha: color[3], bg: hex(bg) }
  })
  const payload = {
    theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    backdrop: document.documentElement.dataset.backdrop === 'on',
    minimal: document.documentElement.dataset.minimal === 'on',
    wallpaper: (window as unknown as { __WP_AVG__?: RGB }).__WP_AVG__ ?? null,
    rows,
  }
  document.title = 'CONTRAST:' + JSON.stringify(payload)
}

// ── 6. 启动 ─────────────────────────────────────────────────────────────────
async function boot() {
  if (GLASS) {
    try {
      putBackdropFile(await makeWallpaper())
    } catch {
      /* 生成壁纸失败就退回无壁纸，不影响截图流程 */
    }
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <MemoryRouter initialEntries={['/settings']}>
        <AuthProvider>
          <Backdrop />
          <Preview />
        </AuthProvider>
      </MemoryRouter>
    </StrictMode>,
  )
  if (REPORT) {
    // 等 Backdrop 的 effect 写完 --bd-dim / --glass-alpha、字体与布局稳定
    window.setTimeout(measure, 900)
  }
}

void boot()
