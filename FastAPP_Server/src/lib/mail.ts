/**
 * 订单邮件通知。
 *
 * 业务链路（用户原话）：工作室在桌面端配一个发件邮箱（SMTP）→ 摄影师账号各自
 * 绑定自己的收件邮箱 → 有新订单时，用工作室邮箱给该单摄影师的邮箱发一封通知邮件。
 *
 * 几条刻意的设计：
 *  1. 发信永远不能阻塞下单：调用方一律 `void sendOrderCreatedMail(id).catch(...)`，
 *     这里也保证「配置缺失 / 没绑收件人 / SMTP 报错」都只返回结果，不向外抛异常。
 *  2. 没配好就不发，但要在订单日志里留痕（action=mail_skipped，payload.reason），
 *     否则店长只会觉得"怎么没收到邮件"，查不到原因。
 *  3. SMTP 密码明文存 settings.mailConfig（内网自托管取舍，见 README/报告）；
 *     接口层永远只回 hasPass，不回传明文。
 *  4. 邮件正文不出现客户手机号全量，最多尾号 4 位。
 */
import { createTransport, type Transporter } from 'nodemailer'
import { exec, one } from '../db'
import { newId } from './id'

// ------------------------------------------------------------ 配置

/** 收件邮箱格式校验（够用的宽松版本：本地部分@域名，域名带点）。 */
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/** settings 表里 k='mailConfig' 的 JSON 形状。 */
export interface MailConfig {
  enabled: boolean
  host: string
  port: number
  secure: boolean
  user: string
  pass: string
  from: string
  fromName: string
}

export const MAIL_DEFAULTS: Readonly<MailConfig> = {
  enabled: false,
  host: '',
  port: 465,
  secure: true,
  user: '',
  pass: '',
  from: '',
  fromName: '两小只摄影',
}

const MAX = { host: 120, user: 160, pass: 200, from: 160, fromName: 40 }

function text(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

/**
 * 把「数据库里读出来的任意值」归一化成 MailConfig。
 * 纯函数：不碰 DB，测试可以直接喂脏数据（字符串 JSON / null / 坏字段）。
 */
export function normalizeMailConfig(raw: unknown): MailConfig {
  let value = raw
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      value = {}
    }
  }
  const o = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const port = Number(o.port)
  return {
    enabled: o.enabled === true || o.enabled === '1' || o.enabled === 1,
    host: text(o.host, MAX.host),
    port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : MAIL_DEFAULTS.port,
    secure: o.secure === undefined ? MAIL_DEFAULTS.secure : o.secure === true || o.secure === '1' || o.secure === 1,
    user: text(o.user, MAX.user),
    pass: text(o.pass, MAX.pass),
    from: text(o.from, MAX.from),
    fromName: text(o.fromName, MAX.fromName) || MAIL_DEFAULTS.fromName,
  }
}

/** 配置里还缺哪些必填项；返回空数组＝可以发信。from 可省（退回 user）。 */
export function mailConfigMissing(cfg: MailConfig): string[] {
  const missing: string[] = []
  if (!cfg.host) missing.push('host')
  if (!cfg.port) missing.push('port')
  if (!cfg.user) missing.push('user')
  // 密码可能是"还没保存过"的空串；host 有了但 pass 空，说明确实没配
  if (!cfg.pass) missing.push('pass')
  return missing
}

/** 读 settings.mailConfig。DB 出错会抛，由调用方决定兜底。 */
export async function loadMailConfig(): Promise<MailConfig> {
  const row = await one<{ v: unknown }>('SELECT v FROM settings WHERE k = ? LIMIT 1', ['mailConfig'])
  return normalizeMailConfig(row?.v ?? null)
}

/** 写回 settings.mailConfig（整包覆盖，调用方负责合并 pass 等字段）。 */
export async function saveMailConfig(cfg: MailConfig): Promise<MailConfig> {
  const clean = normalizeMailConfig(cfg)
  await exec('INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [
    'mailConfig',
    JSON.stringify(clean),
  ])
  return clean
}

// ------------------------------------------------------------ 渲染（纯函数）

/** 渲染邮件需要的订单字段（DB 下划线命名）。 */
export interface OrderMailRow {
  id: string
  order_no: string
  package_name: string
  total_amount: number
  scheduled_date: string
  slot_start: string
  slot_end: string
  location_type: string
  location_detail: string
  contact_name: string
  contact_phone: string
}

const LOCATION_LABELS: Record<string, string> = {
  outdoor: '外景',
  comic_con: '漫展',
}

/** 分 → 元，固定两位小数（23800 → "238.00"）。 */
export function formatYuan(cents: number): string {
  const n = Number.isFinite(cents) ? Math.round(cents) : 0
  return (n / 100).toFixed(2)
}

/** 手机号只留尾号 4 位：13800001234 → "尾号 1234"；没有号码就写"未留手机号"。 */
export function maskPhone(phone: string | null | undefined): string {
  const digits = String(phone ?? '').replace(/\D/g, '')
  if (!digits) return '未留手机号'
  if (digits.length < 4) return `尾号 ${digits}`
  return `尾号 ${digits.slice(-4)}`
}

function escapeHtml(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&#39;'
    }
  })
}

function timeText(order: OrderMailRow): string {
  const start = order.slot_start || ''
  const end = order.slot_end || ''
  const range = start && end ? `${start}–${end}` : start || end || '待定'
  return `${order.scheduled_date || '待定'} ${range}`
}

function placeText(order: OrderMailRow): string {
  const label = LOCATION_LABELS[order.location_type] ?? order.location_type ?? '拍摄地点'
  const detail = (order.location_detail ?? '').trim()
  return detail ? `${label} · ${detail}` : label
}

/**
 * 把订单一句话渲染成邮件。纯函数、不碰网络/DB，测试直接断言。
 * 返回 { subject, text, html }：text 给不支持 HTML 的客户端，html 是同一份内容的简单排版。
 */
export function renderOrderMail(order: OrderMailRow): { subject: string; text: string; html: string } {
  const orderNo = order.order_no || order.id
  const packageName = order.package_name || '未命名套系'
  const customer = order.contact_name || '客户'
  const phone = maskPhone(order.contact_phone)
  // "（手机尾号 1234）"；没留号码时别显示成"手机未留手机号"
  const customerText = phone === '未留手机号' ? `${customer}（未留手机号）` : `${customer}（手机${phone}）`
  const amount = formatYuan(order.total_amount)
  const time = timeText(order)
  const place = placeText(order)

  const subject = `【两小只摄影】新订单 ${orderNo} · ${packageName}`

  const lines = [
    `【两小只摄影】新订单提醒`,
    ``,
    `客户：${customerText}`,
    `套系：${packageName}`,
    `拍摄时间：${time}`,
    `地点：${place}`,
    `金额：¥${amount}`,
    `订单号：${orderNo}`,
    `订单ID：${order.id}`,
    ``,
    `请打开桌面端或商家端 App 处理这张单（确认定金 / 联系客户 / 排期）。`,
    ``,
    `—— 此邮件由工作室邮箱自动发送；如不需要可在「设置 → 邮件通知」里停用。`,
  ]
  const text = lines.join('\n')

  const row = (label: string, value: string) =>
    `<tr><td style="padding:4px 12px 4px 0;color:#888;white-space:nowrap">${escapeHtml(label)}</td>` +
    `<td style="padding:4px 0;color:#222">${escapeHtml(value)}</td></tr>`
  const html = [
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;font-size:14px;line-height:1.7;color:#222">`,
    `<p style="margin:0 0 12px;font-size:16px;font-weight:600">【两小只摄影】新订单提醒</p>`,
    `<table style="border-collapse:collapse">`,
    row('客户', customerText),
    row('套系', packageName),
    row('拍摄时间', time),
    row('地点', place),
    row('金额', `¥${amount}`),
    row('订单号', orderNo),
    row('订单ID', order.id),
    `</table>`,
    `<p style="margin:14px 0 0">请打开桌面端或商家端 App 处理这张单（确认定金 / 联系客户 / 排期）。</p>`,
    `<p style="margin:10px 0 0;color:#999;font-size:12px">此邮件由工作室邮箱自动发送；如不需要可在「设置 → 邮件通知」里停用。</p>`,
    `</div>`,
  ].join('')

  return { subject, text, html }
}

// ------------------------------------------------------------ 发信

function fromHeader(cfg: MailConfig): string {
  const address = cfg.from || cfg.user
  // 中文显示名用 RFC 2047 的 MIME 编码会由 nodemailer 处理；这里传 "名字 <地址>" 即可
  return cfg.fromName ? `"${cfg.fromName}" <${address}>` : address
}

function makeTransport(cfg: MailConfig): Transporter {
  return createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    // 超时都要设：SMTP 服务器半死不活时不能让 Node 进程挂住
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  })
}

/** SMTP 原始错误 → 人能看懂又能排查的一行文本（含错误码/响应码）。 */
export function smtpErrorText(e: unknown): string {
  const err = (e ?? {}) as {
    code?: unknown
    responseCode?: unknown
    response?: unknown
    message?: unknown
  }
  const parts: string[] = []
  if (err.code) parts.push(String(err.code))
  if (err.responseCode) parts.push(`SMTP ${String(err.responseCode)}`)
  if (err.response) parts.push(String(err.response))
  else if (err.message) parts.push(String(err.message))
  if (!parts.length) parts.push(String(e))
  return parts.join(' · ').slice(0, 500)
}

/** 发一封测试邮件（桌面端「测试发信」按钮）。永远 resolve，不抛。 */
export async function sendTestMail(
  cfg: MailConfig,
  to: string,
): Promise<{ ok: boolean; message: string; code?: string }> {
  const missing = mailConfigMissing(cfg)
  if (!cfg.host || !cfg.user || !cfg.pass) {
    return { ok: false, message: `配置不完整，缺：${missing.join('、') || 'host / user / pass'}` }
  }
  const sentAt = new Date().toLocaleString('zh-CN', { hour12: false })
  const lines = [
    '这是一封测试邮件：工作室邮箱配置可用。',
    '',
    `发件账号：${cfg.user}`,
    `SMTP：${cfg.host}:${cfg.port}（${cfg.secure ? 'SSL/TLS' : 'STARTTLS'}）`,
    `发送时间：${sentAt}`,
  ]
  try {
    const info = await makeTransport(cfg).sendMail({
      from: fromHeader(cfg),
      to,
      subject: '【两小只摄影】邮件通知测试',
      text: lines.join('\n'),
      html:
        `<div style="font-family:-apple-system,'Microsoft YaHei',sans-serif;font-size:14px;line-height:1.7;color:#222">` +
        `<p style="margin:0 0 10px;font-weight:600">测试邮件</p>` +
        `<p style="margin:0 0 4px">工作室邮箱配置可用，新订单会从 ${escapeHtml(cfg.user)} 发到摄影师绑定的收件邮箱。</p>` +
        `<p style="margin:8px 0 0;color:#999;font-size:12px">发送时间：${escapeHtml(sentAt)}</p>` +
        `</div>`,
    })
    const accepted = Array.isArray(info.accepted) && info.accepted.length ? `，已投递 ${info.accepted.length} 个地址` : ''
    return { ok: true, message: `测试邮件已发送${accepted}（messageId: ${info.messageId ?? '无'}）` }
  } catch (e) {
    const code = (e as { code?: unknown })?.code
    return { ok: false, message: `发送失败：${smtpErrorText(e)}`, ...(code ? { code: String(code) } : {}) }
  }
}

/** 订单日志留痕；日志写失败绝不影响发信主流程。 */
async function logMail(orderId: string, action: 'mail_sent' | 'mail_skipped' | 'mail_failed', payload: Record<string, unknown>): Promise<void> {
  try {
    await exec('INSERT INTO order_logs (id, order_id, action, payload) VALUES (?,?,?,?)', [
      newId(),
      orderId,
      action,
      JSON.stringify(payload),
    ])
  } catch {
    // 数据库暂时不可用 / 订单id非法：日志只是辅助信息，不能把下单流程带崩
  }
}

/** 收件人：该单摄影师账号的 email；没有就退到店长邮箱；都没有返回 null。 */
async function resolveRecipient(photographer: string): Promise<string | null> {
  if (photographer) {
    const r = await one<{ email: string | null }>(
      `SELECT email FROM users
        WHERE role = 'photographer' AND photographer = ? AND disabled = 0
          AND email IS NOT NULL AND email <> ''
        ORDER BY created_at LIMIT 1`,
      [photographer],
    )
    if (r?.email) return r.email
  }
  const admin = await one<{ email: string | null }>(
    `SELECT email FROM users
      WHERE role = 'admin' AND disabled = 0 AND email IS NOT NULL AND email <> ''
      ORDER BY created_at LIMIT 1`,
  )
  return admin?.email ?? null
}

const MAIL_ORDER_FIELDS = `id, order_no, package_name, total_amount, scheduled_date, slot_start, slot_end,
  location_type, location_detail, contact_name, contact_phone, photographer`

export interface SendMailResult {
  /** true = 这次没有真正发信（未启用/配置不全/没订单/没收件人） */
  skipped: boolean
  /** skipped 的原因码，见 report；发送成功时为空 */
  reason?: string
  /** 真正走了 SMTP 时的结果：ok=true 成功，ok=false 失败（含 message 原文） */
  ok?: boolean
  to?: string
  messageId?: string
  message?: string
}

/**
 * 新订单通知邮件。调用方应当 `void sendOrderCreatedMail(id).catch(() => undefined)`，
 * 这里也保证不向外抛（DB 挂了、SMTP 拒了都只是返回结果）。
 *
 * @param orderId 订单 id
 * @param override 仅供单测注入配置：传了这个参数就不会读写 settings、不写 order_logs，
 *                 只验证「配置判断 + 渲染 + 跳过逻辑」，不会联网发信（单测里配置不完整/未启用）。
 */
export async function sendOrderCreatedMail(orderId: string, override?: MailConfig): Promise<SendMailResult> {
  const testMode = override !== undefined

  let cfg: MailConfig
  try {
    cfg = testMode ? normalizeMailConfig(override) : await loadMailConfig()
  } catch (e) {
    return { skipped: true, reason: `config_unreadable: ${(e as Error).message}` }
  }

  if (!cfg.enabled) {
    if (!testMode) await logMail(orderId, 'mail_skipped', { reason: 'mail_disabled' })
    return { skipped: true, reason: 'mail_disabled' }
  }

  const missing = mailConfigMissing(cfg)
  if (missing.length) {
    if (!testMode) await logMail(orderId, 'mail_skipped', { reason: 'config_incomplete', missing })
    return { skipped: true, reason: `config_incomplete:${missing.join(',')}` }
  }

  let order: (OrderMailRow & { photographer: string }) | null
  try {
    order = await one<OrderMailRow & { photographer: string }>(
      `SELECT ${MAIL_ORDER_FIELDS} FROM orders WHERE id = ? LIMIT 1`,
      [orderId],
    )
  } catch (e) {
    if (!testMode) await logMail(orderId, 'mail_skipped', { reason: 'db_error', message: (e as Error).message })
    return { skipped: true, reason: `db_error: ${(e as Error).message}` }
  }
  if (!order) {
    if (!testMode) await logMail(orderId, 'mail_skipped', { reason: 'order_not_found' })
    return { skipped: true, reason: 'order_not_found' }
  }

  let to: string | null = null
  try {
    to = await resolveRecipient(order.photographer)
  } catch (e) {
    if (!testMode) await logMail(orderId, 'mail_skipped', { reason: 'db_error', message: (e as Error).message })
    return { skipped: true, reason: `db_error: ${(e as Error).message}` }
  }
  if (!to) {
    if (!testMode) await logMail(orderId, 'mail_skipped', { reason: 'no_recipient', photographer: order.photographer })
    return { skipped: true, reason: 'no_recipient' }
  }

  const mail = renderOrderMail(order)
  try {
    const info = await makeTransport(cfg).sendMail({
      from: fromHeader(cfg),
      to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    })
    if (!testMode) await logMail(orderId, 'mail_sent', { to, subject: mail.subject, messageId: info.messageId })
    return { skipped: false, ok: true, to, messageId: info.messageId }
  } catch (e) {
    const message = smtpErrorText(e)
    if (!testMode) await logMail(orderId, 'mail_failed', { to, message })
    return { skipped: false, ok: false, to, message }
  }
}
