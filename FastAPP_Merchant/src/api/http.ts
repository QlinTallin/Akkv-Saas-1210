import { getApiBase, getToken } from '@/lib/storage'

/** 后端统一返回 {data, meta?}，错误统一 {message, code} */
export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, message: string, code = 'UNKNOWN') {
    super(message)
    this.status = status
    this.code = code
  }
  get isUnauthorized() {
    return this.status === 401
  }
}

let onUnauthorized: (() => void) | null = null
/** 登录态失效时由 AuthProvider 注册回调，避免每处请求都判断 401 */
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn
}

interface ReqOptions {
  data?: unknown
  /** 默认 true：需要登录的接口 */
  auth?: boolean
  timeoutMs?: number
}

/**
 * 客户端来源标记（2026-12-06）。
 * 后端对少数"只能手机端做"的动作做来源校验（目前是 mark_shot：拍摄完成 →
 * 待拷贝），靠这个头区分手机端与桌面工作台；旧安卓包没有头时会退化成 UA 判定。
 * 所有商家端请求统一带上，别在单个调用里再加。
 */
const CLIENT_HEADER = 'X-Client'
const CLIENT_VALUE = 'merchant-mobile'

export async function request<T>(method: string, path: string, opts: ReqOptions = {}): Promise<T> {
  const { data, auth = true, timeoutMs = 15000 } = opts
  const headers: Record<string, string> = { Accept: 'application/json', [CLIENT_HEADER]: CLIENT_VALUE }
  if (data !== undefined) headers['Content-Type'] = 'application/json'
  if (auth) {
    const token = await getToken()
    if (token) headers.Authorization = `Bearer ${token}`
  }

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  let res: Response
  try {
    res = await fetch(getApiBase() + path, {
      method,
      headers,
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: ctrl.signal,
    })
  } catch (e) {
    throw new ApiError(
      0,
      `连不上后端（${getApiBase()}）。检查手机和服务器是否在同一网络、防火墙是否放行、地址是否写错。`,
      'NETWORK',
    )
  } finally {
    clearTimeout(timer)
  }

  const text = await res.text()
  const body = text ? safeJson(text) : null

  if (!res.ok) {
    const message = (body as { message?: string } | null)?.message ?? `请求失败（HTTP ${res.status}）`
    const code = (body as { code?: string } | null)?.code ?? 'HTTP_ERROR'
    if (res.status === 401 && auth) onUnauthorized?.()
    throw new ApiError(res.status, message, code)
  }

  if (body && typeof body === 'object' && 'data' in (body as Record<string, unknown>)) {
    return (body as { data: T }).data
  }
  return body as T
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** 上传图片，后端返回 { data: 'http://.../uploads/xxx.jpg' } */
export async function uploadImage(uri: string): Promise<string> {
  const form = new FormData()
  const name = uri.split('/').pop() ?? `photo-${Date.now()}.jpg`
  form.append('file', {
    uri,
    name,
    type: 'image/jpeg',
  } as unknown as Blob)

  const token = await getToken()
  const res = await fetch(getApiBase() + '/api/upload', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}`, [CLIENT_HEADER]: CLIENT_VALUE } : { [CLIENT_HEADER]: CLIENT_VALUE },
    body: form,
  })
  const body = safeJson(await res.text())
  if (!res.ok) {
    const message = (body as { message?: string } | null)?.message ?? '上传失败'
    throw new ApiError(res.status, message, 'UPLOAD_FAILED')
  }
  return (body as { data: string }).data
}
