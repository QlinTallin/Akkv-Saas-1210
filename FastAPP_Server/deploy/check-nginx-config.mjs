#!/usr/bin/env node
/**
 * nginx 配置静态检查（没有 docker / 本机 nginx 时的兜底校验）。
 *
 *   node deploy/check-nginx-config.mjs                    # 静态检查 + 尝试真实 nginx -t
 *   node deploy/check-nginx-config.mjs --no-real          # 只做静态检查
 *
 * 真实的 nginx -t 优先用 docker：
 *   docker run --rm -v "$PWD/deploy/nginx.conf:/etc/nginx/nginx.conf:ro" nginx:alpine nginx -t
 * 本机有 nginx 二进制时也会直接跑 `nginx -t -c <文件>`。两者都没有时明说 SKIP。
 *
 * 检查项（需求 P1：nginx 限制与后端一致、上传限流）：
 *   1. 必须是完整主配置（http{} + events{}），不是 conf.d 片段
 *   2. 花括号配平
 *   3. limit_req_zone 定义在 http{} 内，且 upload zone = rate 5r/s
 *   4. 所有 limit_req zone= 引用的 zone 都有定义；upload location burst=10
 *   5. client_max_body_size 在两个配置里一致，且 ≥ 后端 UPLOAD_MAX_TOTAL_MB（60MB）
 *   6. /uploads 业务目录不能 alias 成静态（原图必须走 Node 门禁 404），public/ 才可静态
 */

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const FILES = ['nginx.conf', 'nginx.docker.conf'].map((f) => join(HERE, f))

/** 后端单次上传总上限（UPLOAD_MAX_TOTAL_MB 默认 60）：nginx 必须 ≥ 这个值 */
export const BACKEND_MAX_TOTAL_MB = 60

function stripComments(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, ''))
    .join('\n')
}

function sizeToBytes(raw) {
  const m = /^(\d+)\s*([kKmMgG])?$/.exec(String(raw).trim())
  if (!m) return null
  const n = Number(m[1])
  const unit = (m[2] ?? '').toLowerCase()
  return n * (unit === 'g' ? 1024 ** 3 : unit === 'm' ? 1024 ** 2 : unit === 'k' ? 1024 : 1)
}

/** 花括号配平（配置里没有引号内花括号场景，够用） */
function braceBalance(text) {
  let depth = 0
  for (const ch of text) {
    if (ch === '{') depth += 1
    if (ch === '}') depth -= 1
    if (depth < 0) return -1
  }
  return depth
}

/** 返回该位置所处的上下文链，例如 ['main','http','server'] */
function contextAt(text, offset) {
  const stack = ['main']
  const re = /[{}]/g
  let m
  while ((m = re.exec(text)) && m.index < offset) {
    if (m[0] === '{') {
      const before = text.slice(0, m.index).replace(/\s+$/, '')
      // 取 '{' 前面的最后一个标识符，例如 `http {` → http、`server {` → server
      const tail = before.slice(-80)
      const word = /([a-zA-Z_][a-zA-Z0-9_]*)[^{};]*$/.exec(tail)
      stack.push(word ? word[1] : 'block')
    } else {
      stack.pop()
    }
  }
  return stack
}

export function checkConfig(text, filename = '') {
  const errors = []
  const warnings = []
  const src = stripComments(text)
  const fail = (msg) => errors.push(`${filename}: ${msg}`)

  if (!/^\s*worker_processes\b/m.test(src)) fail('缺少 worker_processes（看起来不像完整主配置）')
  if (!/\bevents\s*\{/.test(src)) fail('缺少 events{}（这是 conf.d 片段，不能直接 nginx -t）')
  if (!/\bhttp\s*\{/.test(src)) fail('缺少 http{}（limit_req_zone / upstream 都需要它）')

  const balance = braceBalance(src)
  if (balance !== 0) fail(`花括号不配平，depth=${balance}`)

  // 1) limit_req_zone 必须在 http{} 里
  const zoneDefs = new Map()
  const zoneRe = /limit_req_zone\s+(\S+)\s+zone=([a-zA-Z0-9_]+):(\d+[kKmMgG]?)\s+rate=(\d+)r\/s\s*;/g
  let zm
  while ((zm = zoneRe.exec(src))) {
    const ctx = contextAt(src, zm.index)
    if (!ctx.includes('http')) fail(`limit_req_zone ${zm[2]} 不在 http{} 内（nginx -t 会报 unknown limit_req_zone）`)
    zoneDefs.set(zm[2], { rate: Number(zm[4]), size: zm[3], var: zm[1] })
  }
  if (!zoneDefs.has('upload')) fail("缺少 limit_req_zone zone=upload（上传接口限流）")
  else if (zoneDefs.get('upload').rate !== 5) fail(`upload zone rate 应为 5r/s，实际 ${zoneDefs.get('upload').rate}r/s`)
  if (!zoneDefs.has('fastapp_api')) fail('缺少 limit_req_zone zone=fastapp_api（普通接口限流）')

  // 2) 所有 limit_req zone= 引用都要有定义
  const refRe = /limit_req\s+zone=([a-zA-Z0-9_]+)\s+burst=(\d+)\s+nodelay\s*;/g
  let rm
  const refs = []
  while ((rm = refRe.exec(src))) {
    refs.push({ zone: rm[1], burst: Number(rm[2]), index: rm.index })
    if (!zoneDefs.has(rm[1])) fail(`limit_req 引用了未定义的 zone=${rm[1]}`)
  }
  const uploadRef = refs.find((r) => r.zone === 'upload')
  if (!uploadRef) fail('没有 limit_req zone=upload（上传接口没用上限流）')
  else if (uploadRef.burst !== 10) fail(`upload 的 burst 应为 10，实际 ${uploadRef.burst}`)
  const uploadLocation = /location\s+\/api\/upload\s*\{[\s\S]*?limit_req\s+zone=upload\b/.test(src)
  if (!uploadLocation) fail('limit_req zone=upload 没有放在 /api/upload location 里')

  // 3) client_max_body_size：同值、≥ 后端总上限
  const sizes = [...src.matchAll(/client_max_body_size\s+([^;]+);/g)].map((m) => ({ raw: m[1].trim(), bytes: sizeToBytes(m[1]) }))
  if (sizes.length === 0) fail('缺少 client_max_body_size')
  for (const s of sizes) {
    if (s.bytes === null) fail(`client_max_body_size 值无法解析：${s.raw}`)
    else if (s.bytes < BACKEND_MAX_TOTAL_MB * 1024 * 1024) {
      fail(`client_max_body_size ${s.raw} 小于后端上限 ${BACKEND_MAX_TOTAL_MB}MB（nginx 会先回 413）`)
    }
  }

  // 4) /uploads 业务目录不能 alias 成静态
  if (/location\s+\/uploads\/\s*\{[^}]*alias\s+[^;]*;/s.test(src)) {
    fail('/uploads/ 仍然 alias 到磁盘（业务原图会绕过 Node 门禁直接可下载）')
  }
  if (!/location\s+\/uploads\/public\/\s*\{[^}]*alias\s+/s.test(src)) {
    fail('缺少 /uploads/public/ 静态 location（公开素材需要它）')
  }
  if (!/location\s+\/uploads\/\s*\{[^}]*proxy_pass\s+http:\/\//s.test(src)) {
    fail('/uploads/ 没有 proxy 到 Node（兼容老地址 / 原图 404 需要 Node 处理）')
  }

  return { errors, warnings, sizes, zones: Object.fromEntries(zoneDefs) }
}

function realNginxCheck(file) {
  const which = (bin) => {
    try {
      execFileSync(process.platform === 'win32' ? 'where' : 'sh', process.platform === 'win32' ? [bin] : ['-c', `command -v ${bin}`], {
        stdio: 'pipe',
      })
      return true
    } catch {
      return false
    }
  }

  if (which('docker')) {
    try {
      const out = execFileSync('docker', ['run', '--rm', '-v', `${file}:/etc/nginx/nginx.conf:ro`, 'nginx:alpine', 'nginx', '-t'], {
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 120_000,
      })
      return { ok: true, how: `docker nginx:alpine nginx -t`, output: out.trim() }
    } catch (e) {
      return {
        ok: false,
        how: 'docker nginx:alpine nginx -t',
        output: `${e.stdout ?? ''}${e.stderr ?? ''}`.trim() || String(e),
      }
    }
  }
  if (which('nginx')) {
    try {
      const out = execFileSync('nginx', ['-t', '-c', file], { encoding: 'utf8', stdio: 'pipe', timeout: 60_000 })
      return { ok: true, how: `nginx -t -c ${file}`, output: out.trim() }
    } catch (e) {
      return { ok: false, how: `nginx -t -c ${file}`, output: `${e.stdout ?? ''}${e.stderr ?? ''}`.trim() || String(e) }
    }
  }
  return { ok: null, how: 'nginx -t', output: 'SKIP: 本机既没有 docker 也没有 nginx 二进制' }
}

function main() {
  const noReal = process.argv.includes('--no-real')
  let failed = false
  const sizeSummary = []

  for (const file of FILES) {
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch (e) {
      console.error(`[FAIL] ${file}: 读不到文件：${e.message}`)
      failed = true
      continue
    }
    const res = checkConfig(text, file.split(/[\\/]/).pop())
    if (res.errors.length > 0) {
      failed = true
      for (const err of res.errors) console.error(`[FAIL] ${err}`)
    } else {
      for (const s of res.sizes) sizeSummary.push(s.raw)
      console.log(`[OK]   ${file.split(/[\\/]/).pop()} 静态检查通过（client_max_body_size=${res.sizes.map((s) => s.raw).join(',')}，zones=${Object.keys(res.zones).join('/')}）`)
    }
  }

  // 两个配置的上限必须一致
  const unique = [...new Set(sizeSummary)]
  if (unique.length > 1) {
    console.error(`[FAIL] 两个 nginx 配置的 client_max_body_size 不一致：${unique.join(' vs ')}`)
    failed = true
  }

  if (!noReal && !failed) {
    for (const file of FILES) {
      const real = realNginxCheck(file)
      if (real.ok === true) console.log(`[OK]   ${file.split(/[\\/]/).pop()} 真实校验通过（${real.how}）`)
      else if (real.ok === false) {
        console.error(`[FAIL] ${file.split(/[\\/]/).pop()} 真实校验失败（${real.how}）：\n${real.output}`)
        failed = true
      } else {
        console.log(`[SKIP] ${file.split(/[\\/]/).pop()} 真实 nginx -t 未执行（${real.output}）`)
        console.log('       有 docker 的机器上执行：')
        console.log(`       docker run --rm -v "${file}:/etc/nginx/nginx.conf:ro" nginx:alpine nginx -t`)
      }
    }
  }

  if (failed) {
    console.error('\n检查失败')
    process.exit(1)
  }
  console.log('\n检查通过')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
