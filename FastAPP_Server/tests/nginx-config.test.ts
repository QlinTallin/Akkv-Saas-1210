import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { config } from '../src/config'

/**
 * nginx 限制一致性（需求 P1）。
 *
 * 背景：deploy/nginx.conf 与 deploy/nginx.docker.conf 都是 12m，
 * 而后端 UPLOAD_MAX_TOTAL_MB=60 / 单文件 30MB —— 用户传大图时 nginx 先回
 * 413 的 HTML 页面，客户端只看到"服务器内部错误"。这里锁死：
 *   - 两个配置 client_max_body_size 一致，且 ≥ 后端总上限（60MB）
 *   - limit_req_zone 定义在 http{} 里（片段里会 nginx -t 报 unknown limit_req_zone）
 *   - /api/upload 有单独的 upload zone（rate 5r/s、burst 10）
 *   - /uploads 业务目录不被 alias 成静态（否则原图绕过 Node 门禁）
 *
 * 真实 `nginx -t` 在本机没有 docker/nginx 时无法执行，由
 * deploy/check-nginx-config.mjs 的静态检查兜底（本测试会调用它）。
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const DEPLOY = join(HERE, '..', 'deploy')

function readConf(name: string): string {
  return readFileSync(join(DEPLOY, name), 'utf8')
}

function sizeToBytes(raw: string): number {
  const m = /^(\d+)\s*(k|m|g)?$/i.exec(raw.trim())
  assert.ok(m, `无法解析大小：${raw}`)
  const n = Number(m[1])
  const unit = (m[2] ?? '').toLowerCase()
  return n * (unit === 'g' ? 1024 ** 3 : unit === 'm' ? 1024 ** 2 : unit === 'k' ? 1024 : 1)
}

test('nginx config: client_max_body_size 两个配置一致且不小于后端总上限', () => {
  const files = ['nginx.conf', 'nginx.docker.conf'] as const
  const sizes: number[] = []
  for (const f of files) {
    const text = readConf(f)
    const matches = [...text.matchAll(/client_max_body_size\s+([^;]+);/g)].map((m) => m[1].trim())
    assert.ok(matches.length >= 1, `${f} 缺少 client_max_body_size`)
    for (const raw of matches) sizes.push(sizeToBytes(raw))
    assert.doesNotMatch(text, /client_max_body_size\s+12m/, `${f} 还留着旧的 12m`)
  }
  assert.ok(new Set(sizes).size === 1, `两个配置的 client_max_body_size 不一致：${sizes.join(', ')}`)
  const backendBytes = config.upload.totalMaxMb * 1024 * 1024
  assert.ok(
    sizes[0]! >= backendBytes,
    `nginx 上限 ${sizes[0]! / 1024 / 1024}MB 小于后端上限 ${config.upload.totalMaxMb}MB，nginx 会先 413`,
  )
  assert.equal(sizes[0], 64 * 1024 * 1024, '统一为 64m（与 UPLOAD_MAX_TOTAL_MB=60 匹配）')
})

test('nginx config: limit_req_zone 在 http{} 内，上传接口用 upload zone', () => {
  for (const f of ['nginx.conf', 'nginx.docker.conf'] as const) {
    const text = readConf(f)
    assert.match(text, /^\s*worker_processes\b/m, `${f} 应是完整主配置`)
    assert.match(text, /\bevents\s*\{/, `${f} 缺少 events{}`)
    assert.match(text, /\bhttp\s*\{/, `${f} 缺少 http{}`)

    const httpAt = text.indexOf('http {')
    const zoneAt = text.indexOf('limit_req_zone $binary_remote_addr zone=upload:10m rate=5r/s;')
    assert.ok(zoneAt > 0, `${f} 缺少 limit_req_zone zone=upload`)
    assert.ok(zoneAt > httpAt, `${f} 的 limit_req_zone 必须在 http{} 内（片段里会 nginx -t 失败）`)

    // /api/upload location 里要有 upload zone 的限流
    assert.match(
      text,
      /location\s+\/api\/upload\s*\{[\s\S]*?limit_req\s+zone=upload\s+burst=10\s+nodelay\s*;/,
      `${f} 的 /api/upload 缺少 limit_req zone=upload burst=10 nodelay`,
    )
    assert.match(text, /fastapp_api:10m\s+rate=20r\/s;/, `${f} 缺少 fastapp_api zone 定义`)
  }
})

test('nginx config: 业务原图不能走 /uploads 静态 alias', () => {
  for (const f of ['nginx.conf', 'nginx.docker.conf'] as const) {
    const text = readConf(f)
    assert.doesNotMatch(
      text,
      /location\s+\/uploads\/\s*\{[^}]*alias\s+[^;]*uploads\/;/s,
      `${f} 仍把 /uploads/ 整个目录 alias 成静态，原图可绕过 Node 门禁直链下载`,
    )
    assert.match(text, /location\s+\/uploads\/public\/\s*\{/, `${f} 缺少 /uploads/public/ 静态托管`)
    assert.match(text, /location\s+\/uploads\/\s*\{[\s\S]*?proxy_pass\s+http:\/\//, `${f} 的 /uploads/ 应 proxy 到 Node`)
  }
})

test('nginx config: 静态检查脚本可执行且通过（真实 nginx -t 无 docker 时由它兜底）', () => {
  const out = execFileSync(process.execPath, [join(DEPLOY, 'check-nginx-config.mjs'), '--no-real'], {
    encoding: 'utf8',
    timeout: 60_000,
  })
  assert.match(out, /检查通过/)
  assert.match(out, /nginx\.conf .*静态检查通过/)
  assert.match(out, /nginx\.docker\.conf .*静态检查通过/)
})
