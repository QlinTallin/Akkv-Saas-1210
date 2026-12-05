#!/usr/bin/env node
/**
 * check-tokens.mjs — 设计 token 守门（0.6.1 阶段 A）
 *
 * 规则（规范 §1 / §10）：
 *   1. 除 src/tokens.css 外，src/ 下的 CSS 不允许出现 #hex / rgb() / rgba() 色值字面量；
 *   2. src/ 下的 ts/tsx 也不允许，除非该行（或上一行）带 `token-exempt` 注解；
 *   3. src/preview.tsx 是 dev-only 预览入口，整体豁免（但仍会列出，便于审计）。
 *
 * 用法：node scripts/check-tokens.mjs   （发现有残留 → 退出码 1）
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const SRC = join(ROOT, 'src')
const TOKENS = join('src', 'tokens.css')
const LITERAL = /#[0-9a-fA-F]{3,8}\b|rgba?\(/g
const ALLOW_FILES = new Set(['src/preview.tsx']) // dev 预览页

/** @param {string} dir @param {string[]} out */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

/** 去掉注释并保留行号：块注释/行注释替换成等长空白（换行保留） */
function maskComments(text, file) {
  let out = ''
  let i = 0
  let inBlock = false
  let inLine = false
  let inStr = null
  while (i < text.length) {
    const c = text[i]
    const n = text[i + 1]
    if (inBlock) {
      if (c === '*' && n === '/') {
        out += '  '
        i += 2
        inBlock = false
        continue
      }
      out += c === '\n' ? '\n' : ' '
      i++
      continue
    }
    if (inLine) {
      if (c === '\n') {
        out += '\n'
        inLine = false
        i++
        continue
      }
      out += ' '
      i++
      continue
    }
    if (inStr) {
      out += c
      if (c === '\\') {
        out += text[i + 1] ?? ''
        i += 2
        continue
      }
      if (c === inStr) inStr = null
      i++
      continue
    }
    if (c === '/' && n === '*') {
      out += '  '
      i += 2
      inBlock = true
      continue
    }
    if (c === '/' && n === '/') {
      out += '  '
      i += 2
      inLine = true
      continue
    }
    if (c === '"' || c === "'" || c === '`') {
      if (file.endsWith('.tsx') || file.endsWith('.ts')) inStr = c
      out += c
      i++
      continue
    }
    out += c
    i++
  }
  return out
}

const files = walk(SRC)
const violations = []
const exempted = []

for (const abs of files) {
  const rel = relative(ROOT, abs).split(sep).join('/')
  if (!/\.(css|ts|tsx)$/.test(abs)) continue
  if (rel === 'src/tokens.css') continue
  const raw = readFileSync(abs, 'utf8')
  const lines = raw.split('\n')
  const masked = maskComments(raw, rel).split('\n')
  for (let ln = 0; ln < lines.length; ln++) {
    const l = masked[ln] ?? ''
    for (const m of l.matchAll(LITERAL)) {
      const where = `${rel}:${ln + 1}`
      const ctx = lines[ln].trim().slice(0, 120)
      const isExempt =
        ALLOW_FILES.has(rel) ||
        /token-exempt/.test(lines[ln]) ||
        (ln > 0 && /token-exempt/.test(lines[ln - 1]))
      ;(isExempt ? exempted : violations).push({ where, token: m[0], ctx })
    }
  }
}

for (const e of exempted) console.log(`豁免  ${e.where}  ${e.token}  :: ${e.ctx}`)
if (violations.length) {
  console.error('\n发现 ' + violations.length + ' 处硬编码色值（规范 §1 禁止）：')
  for (const v of violations) console.error(`  ${v.where}  ${v.token}  :: ${v.ctx}`)
  console.error('\n修法：改用 src/tokens.css 里的 var(--语义键)；确需字面量（canvas 等）请加 token-exempt 注解并说明原因。')
  process.exit(1)
}
console.log(`\nOK：${files.filter((f) => /\.(css|ts|tsx)$/.test(f)).length} 个文件已扫描，` +
  `CSS/TS 无硬编码色值；豁免 ${exempted.length} 处（见上）。`)
