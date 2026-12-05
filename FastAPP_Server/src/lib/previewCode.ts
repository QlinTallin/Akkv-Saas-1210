import { randomBytes } from 'node:crypto'

/**
 * H5 预览的一次性短效码。
 *
 * 背景：以前 `GET /api/preview/page?token=<admin jwt>` 把 30 天的后台令牌
 * 直接放在 URL 里 —— 会进浏览器历史、nginx access log、Referer，泄露一次
 * 就等于把后台上传权限交出去。现在改成：后台先拿自己的令牌换一个 5 分钟、
 * 用一次就作废的随机 code，URL 里只出现 code。
 */

export const PREVIEW_CODE_TTL_MS = 5 * 60_000

/** 页面内 XHR 用的会话码：可重复用，但只活 30 分钟，不是后台 JWT */
const PREVIEW_SESSION_TTL_MS = 30 * 60_000

const codes = new Map<string, { token: string; expiresAt: number }>()
/** 会话码 → 后台令牌。页面渲染完把会话码注入 H5，后续请求都带它 */
const sessions = new Map<string, { token: string; expiresAt: number }>()

/** 发码：只把 code 给前端，token 留在服务端内存里 */
export function issuePreviewCode(token: string, now = Date.now()): string {
  // 顺手清理过期码，防止长期运行内存里堆一堆
  for (const [k, v] of codes) {
    if (v.expiresAt <= now) codes.delete(k)
  }
  const code = randomBytes(24).toString('base64url')
  codes.set(code, { token, expiresAt: now + PREVIEW_CODE_TTL_MS })
  return code
}

/** 换码：无论成功失败都删除（用后即焚，防止同一个 code 被重放） */
export function consumePreviewCode(code: string, now = Date.now()): string | null {
  const hit = codes.get(code)
  codes.delete(code)
  if (!hit || hit.expiresAt <= now) return null
  return hit.token
}

/** 发页面会话码（可重复用、短 TTL），用于替换"把后台 JWT 塞进页面脚本" */
export function issuePreviewSession(token: string, ttlMs = PREVIEW_SESSION_TTL_MS, now = Date.now()): string {
  for (const [k, v] of sessions) {
    if (v.expiresAt <= now) sessions.delete(k)
  }
  const code = randomBytes(24).toString('base64url')
  sessions.set(code, { token, expiresAt: now + ttlMs })
  return code
}

/** 解析页面会话码；不是会话码或已过期返回 null */
export function previewSessionToken(code: string, now = Date.now()): string | null {
  const hit = sessions.get(code)
  if (!hit || hit.expiresAt <= now) return null
  return hit.token
}
