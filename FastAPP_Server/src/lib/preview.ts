import type { Request } from 'express'
import { verifyToken } from '../auth'
import { loadDraft } from '../services/content'
import type { ContentPayload } from '../services/content'
import { previewSessionToken } from './previewCode'

/**
 * 预览凭据：后台点「预览」时用后台令牌换一个一次性短效 code
 * （POST /api/preview/session），页面内 XHR/fetch 带的是短效会话码，
 * cookie 里也是短效码 —— 30 天的后台 JWT 不再出现在 URL / 页面源码里。
 *
 * 兼容：老客户端仍可能直接传后台 JWT，这里继续认（标注 deprecated，
 * 等 console 改成先换 code 就能彻底去掉）。
 */
export function previewPayloadFrom(req: Request): Promise<ContentPayload | null> {
  // 优先看请求头：iframe 里注入的脚本会给每个 XHR/fetch 带上这个头。
  // 跨站 iframe 下 SameSite=Lax 的 cookie 不会带上去，所以 cookie 只作兜底（生产同源时更省事）。
  const headerToken = String(req.headers['x-preview-token'] ?? '')
  const fromHeader = resolveCredential(headerToken)
  if (fromHeader && merchantTokenOk(fromHeader)) {
    return loadDraft().then((d) => (d ? d.payload : null))
  }
  const raw = String(req.headers.cookie ?? '')
  const hit = raw.split(';').map((x) => x.trim()).find((x) => x.startsWith('qtna_preview='))
  if (!hit) return Promise.resolve(null)
  const credential = decodeURIComponent(hit.slice('qtna_preview='.length))
  const token = resolveCredential(credential)
  if (!token || !merchantTokenOk(token)) return Promise.resolve(null)
  return loadDraft().then((d) => (d ? d.payload : null))
}

/** 后台令牌必须属于商家侧；客户令牌不能拿来看草稿 */
export function merchantTokenOk(token: string): boolean {
  if (!token) return false
  try {
    const payload = verifyToken(token)
    return payload.role === 'admin' || payload.role === 'photographer'
  } catch {
    return false
  }
}

/** 凭据可能是一次性 code / 页面会话码 / 老的 JWT，统一解析成后台令牌 */
function resolveCredential(raw: string): string | null {
  if (!raw) return null
  if (merchantTokenOk(raw)) return raw
  return previewSessionToken(raw)
}
