#!/usr/bin/env node
/**
 * 订单链路回归审核（只读，不写库）
 *
 * 用法：
 *   node tools/audit-order-flow.mjs                    # 默认打本机 3000
 *   BASE=http://192.168.100.249:3000 ADMIN_PHONE=13800000000 node tools/audit-order-flow.mjs
 *
 * 它做的是"事后核对"：拿管理员令牌把所有订单拉一遍，逐单检查
 * 状态与字段是否自相矛盾（而不是重新走一遍下单流程）。
 * 任何一条 FAIL 都意味着"这个版本不能发"。
 */
const BASE = (process.env.BASE || 'http://127.0.0.1:3000').replace(/\/+$/, '')
const PHONE = process.env.ADMIN_PHONE || '13800000000'
const CODE = process.env.DEV_CODE || '1234'

let pass = 0
const fails = []
function check(name, ok, detail = '') {
  if (ok) { pass++; return }
  fails.push(`${name}${detail ? ' — ' + detail : ''}`)
}
async function j(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = { raw: text.slice(0, 200) } }
  return { status: res.status, data }
}

/**
 * 解 API 信封。后端统一返回 { data: ... }，但 j() 拿到的 data 已经是整个 body
 * （即 { data: ... } 本身），所以业务载荷在 r.data.data 里。之前脚本直接拿
 * r.data 当订单数组/详情对象，导致 orders.slice 崩溃、full.files 永远为空——
 * 这是脚本判定 bug，不是后端问题。这里统一拆一层，兼容裸数组和分页 items。
 */
function payload(r) {
  let d = r?.data
  if (d && typeof d === 'object' && !Array.isArray(d) && 'data' in d) d = d.data
  return d
}

const TERMINAL = new Set(['delivered', 'cancelled'])

async function main() {
  const health = await j('GET', '/api/site/health')
  check('服务器可达 /api/site/health', health.status === 200, `status=${health.status}`)
  if (health.status !== 200) return finish()

  // 开发登录：先取验证码，再换令牌
  const sent = await j('POST', '/api/auth/phone-code', { phone: PHONE })
  check('管理员取验证码', sent.status === 200, `status=${sent.status}`)
  const code = sent.data?.devCode || sent.data?.data?.devCode || CODE
  const login = await j('POST', '/api/auth/phone-login', { phone: PHONE, code })
  const token = login.data?.token || login.data?.data?.token
  check('管理员登录', Boolean(token), `status=${login.status} code=${login.data?.code ?? ''}`)
  if (!token) return finish()

  const list = await j('GET', '/api/admin/orders', null, token)
  const listPayload = payload(list)
  const orders = Array.isArray(listPayload) ? listPayload : listPayload?.items ?? []
  check('拉取订单列表', Array.isArray(orders) && list.status === 200, `status=${list.status}`)

  let checked = 0
  for (const o of orders.slice(0, 20)) {
    const id = o.id
    if (!id) continue
    const full = await j('GET', `/api/admin/orders/${id}/full`, null, token)
    const d = payload(full) || {}
    const order = d.order || o
    const st = order.status
    checked++
    const tag = `${String(order.orderNo || id).slice(-6)}(${st})`

    if (st === 'delivered') {
      check(`[${tag}] 已交付必须有 deliveredAt`, Boolean(order.deliveredAt || order.delivered_at), 'delivered 但无交付时间 → 准点率会算错')
      check(`[${tag}] 已交付必须有取件链接或终稿`, Boolean(order.downloadUrl || (d.files || []).some((f) => f.kind === 'final')), '交付了却没有任何可取的东西')
    }
    if (st !== 'delivered') {
      check(`[${tag}] 未交付不得暴露取件链接`, !order.downloadUrl, '非 delivered 却返回 downloadUrl（假链接）')
    }
    if (order.shootEndedAt || order.shoot_ended_at) {
      check(`[${tag}] 结束拍摄必须有净时长`, Number.isFinite(order.shootMinutes), 'shootEndedAt 有值但 shootMinutes 为空')
      check(`[${tag}] 净时长不得为负`, !Number.isFinite(order.shootMinutes) || order.shootMinutes >= 0, `shootMinutes=${order.shootMinutes}`)
    }
    if (st === 'selecting') {
      const prev = (d.files || []).filter((f) => f.kind === 'preview').length
      check(`[${tag}] 选图期必须有待选图`, prev > 0, '状态是客户选图但没有 preview 文件 → 客户会看到空页')
    }
    if (Array.isArray(d.selections) && d.selections.length) {
      const picked = d.selections.filter((s) => Number(s.picked) === 1).length
      check(`[${tag}] 已选数不得超过总数`, picked <= d.selections.length, `${picked}/${d.selections.length}`)
    }
    const paid = Number(order.paidAmount || 0)
    const total = Number(order.totalAmount || order.total_amount || 0)
    check(`[${tag}] 已收不得大于总额`, !total || paid <= total + 1, `实收 ${paid} / 应收 ${total}`)
    if (st === 'pending_balance') {
      check(`[${tag}] 待尾款必须已收定金`, paid > 0, '一分钱没收到却进入待尾款')
    }
  }
  check('至少核对了 1 单', checked > 0, '没有订单可核对（库被清空了？）')

  // 上传链路的错误码（不该再出现 500）
  const up = await fetch(BASE + '/api/upload', { method: 'POST' })
  check('空上传不放行 500', up.status !== 500, `status=${up.status}`)

  finish(checked)
}

function finish(checked = 0) {
  console.log(`\n== 订单链路审核 ==`)
  console.log(`服务器：${BASE}`)
  console.log(`核对订单：${checked} 单`)
  console.log(`通过：${pass} 项`)
  if (!fails.length) {
    console.log('结果：全部通过 ✅')
    process.exit(0)
  }
  console.log(`失败：${fails.length} 项 ❌`)
  for (const f of fails) console.log('  ✗ ' + f)
  console.log('\n判定：这个版本不能发布。')
  process.exit(1)
}

main().catch((e) => { console.error('审核脚本自身出错：', e); process.exit(2) })
