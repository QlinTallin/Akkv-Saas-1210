import type { Request } from 'express'
import { verifyToken } from '../auth'
import { loadDraft } from '../services/content'
import type { ContentPayload } from '../services/content'

/**
 * 预览凭据：后台点「预览」时由 /api/preview/session 写进一个 httpOnly cookie，
 * 之后这个浏览器标签里所有 /api/site 请求都会带上它 —— H5 包一行代码都不用改。
 *
 * 为什么用 cookie 而不是 query：H5 里的请求是页面自己发的，
 * 把 token 塞进 URL 只能影响第一个请求，后续 XHR 不会继承。
 */
export function previewPayloadFrom(req: Request): Promise<ContentPayload | null> {
  // 优先看请求头：iframe 里注入的脚本会给每个 XHR/fetch 带上这个头。
  // 跨站 iframe 下 SameSite=Lax 的 cookie 不会带上去，所以 cookie 只作兜底（生产同源时更省事）。
  const headerToken = String(req.headers['x-preview-token'] ?? '')
  if (headerToken) {
    const p = checkToken(headerToken)
    if (p) return loadDraft().then((d) => (d ? d.payload : null))
  }
  const raw = String(req.headers.cookie ?? '')
  const hit = raw.split(';').map((x) => x.trim()).find((x) => x.startsWith('qtna_preview='))
  if (!hit) return Promise.resolve(null)
  const token = decodeURIComponent(hit.slice('qtna_preview='.length))
  if (!checkToken(token)) return Promise.resolve(null)
  return loadDraft().then((d) => (d ? d.payload : null))
}

function checkToken(token: string): boolean {
  if (!token) return false
  try {
    const payload = verifyToken(token)
    return payload.role === 'admin' || payload.role === 'photographer'
  } catch {
    return false
  }
}
