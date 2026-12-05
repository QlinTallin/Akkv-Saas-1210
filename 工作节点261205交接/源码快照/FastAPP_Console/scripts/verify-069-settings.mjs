#!/usr/bin/env node
/**
 * 0.6.9 「设置瘦身」验收脚本（CDP 真点击，不是只读代码）。
 *
 * 验证四件事：
 *   1. 设置页不再有「门店信息」「营业规则」两张卡（列出所有卡片标题 + 截图）；
 *   2. 「内容管理 → 门店与文案 → 营业与规则」卡存在，含营业时间/定金比例/预约须知两段；
 *   3. 在页面上改营业时间 + 定金比例，点「保存营业与规则」，接口返回 200 且写入草稿
 *      （再直接查 /api/admin/content/draft 对比值）；
 *   4. 收尾：删掉本次验收产生的草稿（跑之前没有草稿），不给店主留脏数据。
 *
 * 用法（先起 dev server）：
 *   node node_modules/vite/bin/vite.js --port 5210 --strictPort
 *   VERIFY_TOKEN=<后台 token> node scripts/verify-069-settings.mjs
 *
 * token 不写进仓库：从环境变量读，或用 VERIFY_PHONE/VERIFY_CODE 走开发验证码登录。
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = process.env.VERIFY_BASE || 'http://127.0.0.1:5210'
const API = process.env.VERIFY_API || 'http://192.168.100.249:3000'
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const OUT = process.env.VERIFY_OUT || 'D:/Saas(DeepSeek)/发布包/验证截图-0.6.9'
const TOKEN_KEY = 'fastapp.console.token'
const PORT = Number(process.env.VERIFY_CDP_PORT || 9333)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

mkdirSync(OUT, { recursive: true })

async function apiJson(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  return { status: res.status, json: text ? JSON.parse(text) : null }
}

let token = process.env.VERIFY_TOKEN || ''
if (!token) {
  const phone = process.env.VERIFY_PHONE || '13800000000'
  const sent = await apiJson('POST', '/api/auth/phone-code', { phone })
  const code = sent.json?.data?.devCode || process.env.VERIFY_CODE || '1234'
  const login = await apiJson('POST', '/api/auth/phone-login', { phone, code })
  token = login.json?.data?.token || ''
}
if (!token) throw new Error('拿不到后台 token（VERIFY_TOKEN / 开发验证码都失败）')

const before = await apiJson('GET', '/api/admin/content/draft')
const hadDraftBefore = Boolean(before.json?.data?.draft)
console.log('跑之前草稿：', hadDraftBefore ? '有（不会自动清理，请人工确认）' : '无')

const userDir = mkdtempSync(join(tmpdir(), 'edge-verify-069-'))
const edge = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--hide-scrollbars',
    '--window-size=1440,1200',
    `--user-data-dir=${userDir}`,
    `--remote-debugging-port=${PORT}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
)

let ws
try {
  let target = null
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(250)
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) || null
    } catch {
      /* DevTools 还没起来 */
    }
  }
  if (!target) throw new Error('Edge DevTools 没起来')

  ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = () => reject(new Error('CDP 连接失败'))
  })

  let seq = 0
  const pending = new Map()
  const net = []
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id) {
      const p = pending.get(msg.id)
      pending.delete(msg.id)
      if (!p) return
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error)))
      else p.resolve(msg.result)
      return
    }
    if (msg.method === 'Network.responseReceived' && /\/api\/admin\/(settings|content\/draft)/.test(msg.params.response.url)) {
      net.push({ url: msg.params.response.url, status: msg.params.response.status })
    }
  }
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  const evaluate = async (expression, awaitPromise = false) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || '页面 JS 抛错')
    return r.result.value
  }
  const shot = async (name) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
    const file = join(OUT, name)
    writeFileSync(file, Buffer.from(data, 'base64'))
    console.log('截图：', file)
    return file
  }
  const goto = async (path, settle = 2600) => {
    await send('Page.navigate', { url: BASE + path })
    await sleep(settle)
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Network.enable')

  // 1) 注入登录态（token 只进浏览器 localStorage，不落盘到仓库）
  await goto('/login', 1800)
  await evaluate(`localStorage.setItem(${JSON.stringify(TOKEN_KEY)}, ${JSON.stringify(token)})`)

  // 2) 设置页：确认两张卡都不在了
  await goto('/settings', 3200)
  await evaluate(`
    (() => {
      const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '全部展开')
      if (btn) btn.click()
      return Boolean(btn)
    })()
  `)
  await sleep(900)
  const settingsInfo = await evaluate(`
    (() => {
      const titles = [...document.querySelectorAll('.settings-page .ui-card-title, .settings-page .card-title')].map((el) => el.textContent.trim()).filter(Boolean)
      const body = document.body.innerText
      return {
        titles,
        hasStoreInfo: titles.includes('门店信息'),
        hasRules: titles.some((t) => t.includes('营业规则')),
        mentionsStudio: titles.includes('排期规则'),
        bodyHasNoticeField: body.includes('给客户的须知'),
      }
    })()
  `)
  console.log('设置页卡片：', JSON.stringify(settingsInfo, null, 2))
  const shotSettings = await shot('0.6.9-设置页-已删门店信息与营业规则.png')

  // 3) 内容页 → 门店与文案：改营业时间 + 定金比例并保存
  await goto('/content', 4200)
  const contentInfo = await evaluate(`
    (() => {
      const titles = [...document.querySelectorAll('.card-title')].map((el) => el.textContent.trim())
      return { titles, hasRulesCard: titles.includes('营业与规则') }
    })()
  `)
  console.log('内容页卡片：', JSON.stringify(contentInfo, null, 2))
  const shotContent = await shot('0.6.9-内容页-门店与文案-营业与规则.png')

  const NEW_HOURS = process.env.VERIFY_HOURS || '09:00-20:00'
  const NEW_DEPOSIT = process.env.VERIFY_DEPOSIT || '35'
  const setResult = await evaluate(`
    (() => {
      const card = [...document.querySelectorAll('.card')].find((c) => c.querySelector('.card-title')?.textContent.trim() === '营业与规则')
      if (!card) return { ok: false, why: '没找到「营业与规则」卡' }
      const inputs = card.querySelectorAll('.form-grid input')
      if (inputs.length < 2) return { ok: false, why: '营业时间/定金输入框不齐' }
      const setNative = (el, value) => {
        const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }
      setNative(inputs[0], ${JSON.stringify(NEW_HOURS)})
      setNative(inputs[1], ${JSON.stringify(NEW_DEPOSIT)})
      const btn = [...card.querySelectorAll('button')].find((b) => b.textContent.trim() === '保存营业与规则')
      if (!btn) return { ok: false, why: '没找到保存按钮' }
      btn.click()
      return { ok: true, hours: inputs[0].value, deposit: inputs[1].value }
    })()
  `)
  console.log('点击保存：', JSON.stringify(setResult))
  await sleep(3000)

  const afterSave = await evaluate(`
    (() => {
      const okText = [...document.querySelectorAll('.ok-text')].map((el) => el.textContent.trim()).filter(Boolean)
      const errText = [...document.querySelectorAll('.error-text')].map((el) => el.textContent.trim()).filter(Boolean)
      const body = document.body.innerText
      return {
        okText,
        errText,
        draftBanner: /未发布的草稿|有一份未发布/.test(body),
        bodyHasTipsBrief: body.includes('预约须知 · 摘要'),
      }
    })()
  `)
  console.log('保存后页面：', JSON.stringify(afterSave, null, 2))
  console.log('相关接口：', JSON.stringify(net, null, 2))
  const shotSaved = await shot('0.6.9-内容页-改营业时间与定金后保存成功.png')

  // 4) 直接查草稿，确认值真的写进去了
  const draftAfter = await apiJson('GET', '/api/admin/content/draft')
  const ds = draftAfter.json?.data?.draft?.settings || {}
  const savedValues = {
    opensAt: ds.businessHours?.opensAt,
    closesAt: ds.businessHours?.closesAt,
    defaultDurationMin: ds.businessHours?.defaultDurationMin,
    depositRate: ds.payment?.depositRate,
    minDepositCents: ds.payment?.minDepositCents,
    tipsBriefLen: (ds.policies?.['booking.tips_brief'] || '').length,
    tipsFullLen: (ds.policies?.['booking.tips'] || '').length,
  }
  console.log('草稿里的营业与规则：', JSON.stringify(savedValues, null, 2))

  // 5) 收尾：清掉本次验收造的草稿（跑之前没有才清）
  if (!hadDraftBefore) {
    const cleared = await apiJson('DELETE', '/api/admin/content/draft')
    const check = await apiJson('GET', '/api/admin/content/draft')
    console.log('草稿已清理：', JSON.stringify(cleared.json?.data ?? cleared.json), '→ 复查 draft =', check.json?.data?.draft)
  }

  const pass =
    settingsInfo.hasStoreInfo === false &&
    settingsInfo.hasRules === false &&
    settingsInfo.mentionsStudio === true &&
    contentInfo.hasRulesCard === true &&
    setResult.ok === true &&
    savedValues.opensAt === NEW_HOURS.slice(0, 5) &&
    Math.round((savedValues.depositRate ?? 0) * 100) === Number(NEW_DEPOSIT)
  console.log('\n结论：', pass ? '✅ 通过' : '❌ 不通过')
  console.log('截图：', JSON.stringify([shotSettings, shotContent, shotSaved], null, 2))
  process.exitCode = pass ? 0 : 1
} finally {
  try {
    ws?.close()
  } catch {
    /* ignore */
  }
  edge.kill()
  await sleep(600)
  try {
    rmSync(userDir, { recursive: true, force: true })
  } catch {
    /* Windows 上 Edge 可能还占着文件，忽略 */
  }
}
