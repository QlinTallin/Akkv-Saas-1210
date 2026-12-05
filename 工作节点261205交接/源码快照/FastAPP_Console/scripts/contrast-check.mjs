#!/usr/bin/env node
/**
 * 0.5.1 可读性验收：WCAG 对比度实测脚本。
 *
 * 做法（不靠肉眼）：
 *   1. 连上本地 Vite dev server 的 preview.html（设置页预览 + 对比度探针）；
 *   2. 用 headless Edge 打开 8 种组合：浅/深 × 玻璃开/关 × 极简开/关；
 *   3. 页面里把探针元素的 computed color 与「壁纸平均色 → scrim → 祖先逐层
 *      background 合成」后的背景色写进 <title>，本脚本解析后按 WCAG 2.x 公式算；
 *   4. 正文与次要文字都要求 ≥ 4.5:1；并额外检查次要文字不浅于约定下限
 *      （浅色 #3F4759 / 深色 #C3CAD8）。
 *
 * 用法：先起 dev server，再执行
 *   node node_modules/vite/bin/vite.js --port 5199 --strictPort
 *   node scripts/contrast-check.mjs
 */
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = process.env.PREVIEW_BASE || 'http://127.0.0.1:5199'
const EDGE =
  process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const THRESHOLD = 4.5
const FLOOR = { light: '#3f4759', dark: '#c3cad8' }

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 90_000, windowsHide: true },
      (err, stdout) => {
        if (err) reject(err)
        else resolve(stdout)
      },
    )
  })
}

function hexToRgb(h) {
  const m = /^#([0-9a-f]{6})$/i.exec(h.trim())
  if (!m) throw new Error(`坏颜色：${h}`)
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(fg, bg) {
  const a = luminance(fg)
  const b = luminance(bg)
  const hi = Math.max(a, b)
  const lo = Math.min(a, b)
  return (hi + 0.05) / (lo + 0.05)
}

const combos = []
for (const theme of ['light', 'dark']) {
  for (const glass of ['1', '0']) {
    for (const minimal of ['0', '1']) {
      combos.push({ theme, glass, minimal })
    }
  }
}

function label(c) {
  return `${c.theme === 'light' ? '浅色' : '深色'} · 玻璃${c.glass === '1' ? '开' : '关'} · 极简${
    c.minimal === '1' ? '开' : '关'
  }`
}

async function measure(c) {
  const userDir = mkdtempSync(join(tmpdir(), 'edge-contrast-'))
  const url = `${BASE}/preview.html?report=1&theme=${c.theme}&glass=${c.glass}&minimal=${c.minimal}`
  try {
    const dom = await run(EDGE, [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--hide-scrollbars',
      '--virtual-time-budget=9000',
      `--user-data-dir=${userDir}`,
      '--dump-dom',
      url,
    ])
    const m = /<title>CONTRAST:(.*?)<\/title>/s.exec(dom)
    if (!m) throw new Error('页面里没拿到 CONTRAST 结果（预览页是否 500？）')
    const payload = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'))
    return payload
  } finally {
    try {
      rmSync(userDir, { recursive: true, force: true })
    } catch {
      /* Windows 上 Edge 可能还占着文件，忽略 */
    }
  }
}

const results = []
for (const c of combos) {
  process.stdout.write(`测 ${label(c)} … `)
  try {
    const payload = await measure(c)
    results.push({ combo: c, payload })
    console.log('ok')
  } catch (e) {
    console.log('失败：', e.message)
    results.push({ combo: c, error: e.message })
  }
}

let failed = 0
console.log('\n## WCAG 对比度实测（0.5.1）\n')
console.log(
  '| 组合 | 类型 | 取样点 | 文字色 | 合成背景色 | 对比度 | 要求 | 结论 |\n|---|---|---|---|---|---|---|---|',
)
for (const r of results) {
  if (r.error) {
    failed++
    console.log(`| ${label(r.combo)} | - | - | - | - | - | - | ❌ ${r.error} |`)
    continue
  }
  const floorHex = FLOOR[r.combo.theme]
  for (const row of r.payload.rows) {
    if (row.error) {
      failed++
      console.log(`| ${label(r.combo)} | ${row.kind} | ${row.key} | - | - | - | - | ❌ ${row.error} |`)
      continue
    }
    const ratio = contrast(row.text, row.bg)
    const need = 4.5
    const ok = ratio >= need
    // 次要文字不许比约定的下限更浅（更浅 = 灰度更淡）
    let colorOk = true
    if (row.kind === 'muted') {
      const l = luminance(row.text)
      colorOk = l <= luminance(floorHex) + 0.0005
    }
    if (!ok || !colorOk) failed++
    const verdict = ok && colorOk ? '✅' : '❌'
    console.log(
      `| ${label(r.combo)} | ${row.kind === 'body' ? '正文' : '次要'} | ${row.key} | ${row.text} | ${row.bg} | ${ratio.toFixed(2)}:1 | ≥${need}:1 | ${verdict} |`,
    )
  }
  // 每个组合的汇总行
  const worst = Math.min(...r.payload.rows.filter((x) => !x.error).map((x) => contrast(x.text, x.bg)))
  console.log(
    `| **${label(r.combo)}** | 汇总 | 最低对比度 | - | - | **${worst.toFixed(2)}:1** | ≥4.5:1 | ${worst >= 4.5 ? '✅' : '❌'} |`,
  )
}
console.log(`\n共 ${combos.length} 种组合；不达标条目：${failed}`)
process.exit(failed > 0 ? 1 : 0)
