#!/usr/bin/env node
/**
 * 三端地址自检：一条命令看清「每个端现在连的是哪个后端，那个后端活着没」。
 *
 *   node tools/check-addresses.mjs
 *
 * 为什么需要它：三端各自有 .env，改地址时最容易只改了一个，
 * 然后在另一个端上花半小时排查"为什么没数据"。
 */

import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

const APPS = [
  { name: '小程序', dir: 'FastAPP_New', env: '.env', key: 'TARO_APP_API_BASE', mockKey: 'TARO_APP_USE_MOCK' },
  { name: '桌面后台', dir: 'FastAPP_Console', env: '.env', key: 'VITE_API_TARGET', proxy: true },
  { name: '移动端', dir: 'FastAPP_Merchant', env: '.env', key: 'EXPO_PUBLIC_API_BASE' },
]

function readEnv(path) {
  if (!existsSync(path)) return {}
  const out = {}
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  return out
}

const bases = new Set()
console.log('端            地址                                     说明')
console.log('─'.repeat(78))

for (const app of APPS) {
  const envPath = join(root, app.dir, app.env)
  const env = readEnv(envPath)
  let base = env[app.key] ?? ''
  const notes = []

  if (app.proxy && !base) {
    base = env.VITE_API_TARGET ?? ''
    notes.push('经 vite 代理')
  }
  if (app.mockKey && env[app.mockKey] === '1') notes.push('⚠ 正在用 mock 数据，没连后端')
  if (!existsSync(envPath)) notes.push('⚠ 没有 .env')
  if (!base) notes.push('⚠ 没配地址')

  if (base) bases.add(base)
  console.log(
    `${app.name.padEnd(12, ' ')}${(base || '—').padEnd(40, ' ')}${notes.join('；')}`,
  )
}

if (bases.size > 1) {
  console.log('\n⚠ 三个端指向了不同的后端，这是最容易出「一边有一边没有」的原因：')
  for (const b of bases) console.log(`   ${b}`)
}

console.log('\n后端连通性：')
for (const base of bases) {
  const url = `${base.replace(/\/+$/, '')}/api/site/health`
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
    const body = await res.text()
    const ok = res.ok && body.includes('"ok":true')
    console.log(`  ${ok ? '✓' : '✗'} ${url} → ${res.status}`)
  } catch (e) {
    console.log(`  ✗ ${url} → 连不上（${e.code ?? e.name}）`)
  }
}

console.log('\n提醒：内网 IP 只能用于开发者工具与真机调试；')
console.log('      体验版/正式版必须是已备案的 HTTPS 域名，并加进微信 request 合法域名。')
