// Minimal CDP driver for the Tauri app page at ws://127.0.0.1:9222
// usage: node cdp.mjs <command> [args]
//   eval <file.js>    evaluate file content (async IIFE, awaited, returns JSON)
//   reload            reload page
//   info              print page title/url
import { readFileSync } from 'node:fs'

const command = process.argv[2] || 'info'
const arg = process.argv[3]

const pages = await (await fetch('http://127.0.0.1:9222/json/list')).json()
const page = pages.find((p) => p.type === 'page' && p.url.includes('tauri.localhost')) || pages[0]
if (!page) {
  console.error('NO_PAGE')
  process.exit(2)
}

const ws = new WebSocket(page.webSocketDebuggerUrl)
let nextId = 1
const pending = new Map()
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    if (msg.error) reject(new Error(JSON.stringify(msg.error)))
    else resolve(msg.result)
  }
})

function send(method, params = {}) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
}

await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve)
  ws.addEventListener('error', reject)
})

async function evaluate(expression) {
  const res = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  })
  if (res.exceptionDetails) {
    return { ok: false, exception: res.exceptionDetails.text, detail: JSON.stringify(res.exceptionDetails.exception?.description || '') }
  }
  return { ok: true, value: res.result?.value }
}

if (command === 'info') {
  const res = await evaluate('({ title: document.title, url: location.href, body: document.body.innerText.slice(0, 300) })')
  console.log(JSON.stringify(res, null, 2))
} else if (command === 'reload') {
  await send('Page.enable')
  await send('Page.reload', { ignoreCache: true })
  console.log('reloaded')
  await new Promise((r) => setTimeout(r, 4000))
} else if (command === 'eval') {
  const code = readFileSync(arg, 'utf8')
  const wrapped = `(async () => { ${code} })()`
  const res = await evaluate(wrapped)
  console.log(JSON.stringify(res, null, 2))
} else {
  console.error('unknown command')
  process.exit(3)
}
ws.close()
process.exit(0)
