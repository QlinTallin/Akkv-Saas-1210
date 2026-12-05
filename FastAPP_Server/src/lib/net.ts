import { lookup } from 'node:dns/promises'
import net from 'node:net'
import { config } from '../config'
import { ApiError } from '../http'
import { storageInfo } from '../storage'

/**
 * SSRF 防护（订单文件 URL / 导出打包）。
 *
 * 背景：`order_files.url` 以前接受任意地址，`GET /orders/:id/export`
 * 直接 `fetch(f.url)` 打包返回 —— 攻击者可以先把 `http://127.0.0.1:3000/...`
 * 或云厂商元数据地址 `http://169.254.169.254/latest/meta-data/` 写进订单文件，
 * 再点导出把内网响应打包下载走。
 *
 * 两层防护：
 *  1) 写入时：URL 必须是 http(s)，且以本服务 publicBase / 对象存储公开前缀开头（同源白名单）。
 *  2) 读取时：解析后的目标 IP 必须在公网；本服务自身 origin 放行（本地上传就走自己的 /uploads）。
 *     域名每跳 DNS 都重新解析，重定向手动跟随，避免"校验时公网、请求时内网"的 DNS rebinding。
 */

function trimBase(s: string): string {
  return s.replace(/\/+$/, '')
}

/** 允许写入 order_files.url 的公开前缀（本服务 + 对象存储公开域） */
export function allowedFileUrlBases(): string[] {
  const bases: string[] = [config.publicBase]
  try {
    const info = storageInfo()
    if (info.driver === 's3' && info.publicBase) bases.push(info.publicBase)
  } catch {
    // 存储配置异常时不扩大白名单，只留本服务 origin
  }
  return [...new Set(bases.map(trimBase).filter(Boolean))]
}

/** 本服务自身 origin（publicBase 非法时返回 null = 不信任任何自服务地址） */
function selfOrigin(): string | null {
  try {
    return new URL(config.publicBase).origin
  } catch {
    return null
  }
}

/** 只接受 http(s) 且不带 userinfo 的绝对地址；file:// / data: / javascript: 一律 null */
export function parseHttpUrl(raw: string): URL | null {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    if (u.username || u.password) return null
    return u
  } catch {
    return null
  }
}

function hostOf(u: URL): string {
  return u.hostname.replace(/^\[|\]$/g, '').toLowerCase()
}

function isPrivateIpv4(ip: string): boolean {
  const p = ip.split('.').map(Number)
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b] = p as [number, number, number, number]
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12
  if (a === 192 && b === 168) return true // 192.168.0.0/16
  if (a === 169 && b === 254) return true // 169.254.0.0/16，含云元数据 169.254.169.254
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 运营商 NAT
  if (a === 198 && (b === 18 || b === 19)) return true // 198.18.0.0/15 基准测试网段
  if (a >= 224) return true // 组播 / 保留（含 255.255.255.255）
  return false
}

function isPrivateIpv6(ip: string): boolean {
  const v = ip.split('%')[0] ?? ip
  if (v === '::' || v === '::1') return true
  // IPv4-mapped：::ffff:127.0.0.1 或 ::ffff:7f00:1
  const mapped = /^::ffff:(.+)$/.exec(v)
  if (mapped) {
    const tail = mapped[1] ?? ''
    if (net.isIPv4(tail)) return isPrivateIpv4(tail)
    const m = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail)
    if (!m) return true
    const hi = parseInt(m[1] ?? '0', 16)
    const lo = parseInt(m[2] ?? '0', 16)
    return isPrivateIpv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`)
  }
  if (/^f[cd]/.test(v)) return true // fc00::/7 唯一本地地址
  if (/^fe[89ab]/.test(v)) return true // fe80::/10 链路本地
  return false
}

/** 单个 IP 是否属于必须禁止的内网段 */
export function isPrivateIp(ip: string): boolean {
  const raw = ip.trim().toLowerCase()
  const noZone = raw.split('%')[0] ?? raw
  if (net.isIPv4(noZone)) return isPrivateIpv4(noZone)
  if (net.isIPv6(noZone)) return isPrivateIpv6(noZone)
  return false
}

/** 只校验字面量 IP（域名需异步解析，见 assertSafeExportTarget） */
export function isPrivateHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '')
  return net.isIP(h) ? isPrivateIp(h) : false
}

/** 写入时校验：order_files.url 必须来自本服务或对象存储公开前缀 */
export function assertStoredFileUrl(raw: string): void {
  const u = parseHttpUrl(raw)
  if (!u) {
    throw ApiError.badRequest('文件地址必须是 http(s) 绝对地址，不接受 file:// / data:', 'BAD_FILE_URL')
  }
  const clean = `${u.origin}${u.pathname}`
  if (allowedFileUrlBases().some((base) => clean === base || clean.startsWith(`${base}/`))) return
  if (isPrivateHost(hostOf(u))) {
    throw ApiError.forbidden('文件地址不能指向内网地址', 'FILE_URL_INTERNAL')
  }
  throw ApiError.badRequest('文件地址必须来自本服务或对象存储的公开前缀', 'FILE_URL_NOT_ALLOWED')
}

/**
 * 导出时校验解析后的目标：禁内网，但本服务自身 origin / 对象存储公开域放行。
 * 域名会真实解析一次，所有解析结果都必须是公网 IP。
 */
export async function assertSafeExportTarget(raw: string): Promise<URL> {
  const u = parseHttpUrl(raw)
  if (!u) throw ApiError.badRequest('导出文件地址非法（只允许 http/https）', 'BAD_EXPORT_URL')

  const allowedOrigins = new Set<string>()
  const self = selfOrigin()
  if (self) allowedOrigins.add(self)
  try {
    const info = storageInfo()
    if (info.driver === 's3' && info.publicBase) allowedOrigins.add(new URL(info.publicBase).origin)
  } catch {
    // 存储配置异常：不扩大放行范围
  }
  if (allowedOrigins.has(u.origin)) return u

  const host = hostOf(u)
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw ApiError.forbidden('导出目标解析到内网地址，已拒绝', 'EXPORT_BLOCKED')
    return u
  }

  let addrs: Array<{ address: string }>
  try {
    addrs = await lookup(host, { all: true, verbatim: true })
  } catch {
    throw ApiError.badRequest(`导出目标域名无法解析：${host}`, 'EXPORT_DNS_FAILED')
  }
  if (!addrs.length) throw ApiError.badRequest(`导出目标域名无法解析：${host}`, 'EXPORT_DNS_FAILED')
  for (const a of addrs) {
    if (isPrivateIp(a.address)) throw ApiError.forbidden('导出目标域名解析到内网地址，已拒绝', 'EXPORT_BLOCKED')
  }
  return u
}

/**
 * S3 模式的兜底读取：手动跟随重定向，每一跳都重新校验目标。
 * 限制 4 跳、单文件 512MB，超时 60s。
 */
export async function fetchExportBuffer(raw: string, maxBytes = 512 * 1024 * 1024): Promise<Buffer> {
  let current = raw
  for (let hop = 0; hop < 4; hop += 1) {
    const u = await assertSafeExportTarget(current)
    const res = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(60_000) })
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location')
      if (!loc) throw ApiError.badRequest('导出目标返回了空跳转', 'EXPORT_BAD_REDIRECT')
      current = new URL(loc, u).toString()
      continue
    }
    if (!res.ok) throw ApiError.badRequest(`导出目标返回 HTTP ${res.status}`, 'EXPORT_FETCH_FAILED')
    const len = Number(res.headers.get('content-length') ?? 0)
    if (len > maxBytes) throw ApiError.badRequest('导出文件过大', 'EXPORT_TOO_LARGE')
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > maxBytes) throw ApiError.badRequest('导出文件过大', 'EXPORT_TOO_LARGE')
    return buf
  }
  throw ApiError.badRequest('导出目标重定向次数过多', 'EXPORT_BAD_REDIRECT')
}
