import Taro from '@tarojs/taro'
import { STORAGE_KEYS } from '@/shared/constants'
import { ApiError } from './errors'
import { mockRequest } from './mock'

/**
 * 唯一的网络出口。
 *
 * 小程序只认一个 HTTP 地址（TARO_APP_API_BASE），其余全部是相对路径。
 * 想换后端：改 .env 里的 TARO_APP_API_BASE，一行都不用动代码。
 * 后端还没就绪：.env 里 TARO_APP_USE_MOCK=1，请求被本地 mock 接管。
 */
const BASE_URL = (process.env.TARO_APP_API_BASE ?? '').trim().replace(/\/+$/, '')
export const USE_MOCK = process.env.TARO_APP_USE_MOCK === '1'
export const API_BASE = BASE_URL

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
export type QueryValue = string | number | boolean | undefined | null

export interface RequestOptions {
  query?: Record<string, QueryValue>
  data?: unknown
  /** 默认 true；登录、站点内容等公开接口传 false */
  auth?: boolean
  timeout?: number
}

/** 后端统一响应包：{ data, meta? }；出错时非 2xx + { message, code } */
interface Envelope<T> {
  data: T
  meta?: Record<string, unknown>
}

function queryString(query?: Record<string, QueryValue>): string {
  if (!query) return ''
  const parts = Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
  return parts.length ? `?${parts.join('&')}` : ''
}

export function getToken(): string {
  try {
    return (Taro.getStorageSync(STORAGE_KEYS.token) as string) || ''
  } catch {
    return ''
  }
}

export function setToken(token: string): void {
  Taro.setStorageSync(STORAGE_KEYS.token, token)
}

export function clearToken(): void {
  Taro.removeStorageSync(STORAGE_KEYS.token)
  Taro.removeStorageSync(STORAGE_KEYS.user)
}

export async function request<T>(method: HttpMethod, path: string, options: RequestOptions = {}): Promise<T> {
  const { query, data, auth = true, timeout = 15000 } = options

  if (USE_MOCK) {
    return mockRequest<T>(method, path, { query, data, auth })
  }

  const url = `${BASE_URL}${path}${queryString(query)}`
  const header: Record<string, string> = { 'content-type': 'application/json' }
  const token = getToken()
  if (auth && token) header.Authorization = `Bearer ${token}`

  let res: Taro.request.SuccessCallbackResult<any>
  try {
    res = await Taro.request({
      url,
      method,
      data: data as Taro.request.Option['data'],
      header,
      timeout,
    })
  } catch (e) {
    const errMsg = (e as { errMsg?: string })?.errMsg ?? ''
    // 小程序未配置合法域名时 errMsg 会带 url not in domain list
    const hint = errMsg.includes('domain') ? '域名未加入小程序 request 合法域名' : '网络异常，请检查网络后重试'
    throw new ApiError(hint, 0, 'NETWORK')
  }

  const { statusCode } = res
  const body = res.data as (Partial<Envelope<T>> & { message?: string; code?: string }) | T

  if (statusCode >= 200 && statusCode < 300) {
    if (body && typeof body === 'object' && 'data' in (body as object)) {
      return (body as Envelope<T>).data
    }
    return body as T
  }

  const message = (body as { message?: string })?.message ?? `请求失败（${statusCode}）`
  const code = (body as { code?: string })?.code

  if (statusCode === 401) {
    clearToken()
    Taro.eventCenter.trigger('auth:expired')
    throw new ApiError('登录已过期，请重新登录', 401, code ?? 'UNAUTHORIZED')
  }

  throw new ApiError(message, statusCode, code)
}

/** 上传文件（客片/参考图），返回可访问 URL */
export async function uploadFile(filePath: string, field = 'file'): Promise<string> {
  if (USE_MOCK) {
    // mock 模式直接用本地临时路径，方便在没有后端时跑通交互
    return filePath
  }
  const token = getToken()
  const res = await Taro.uploadFile({
    url: `${BASE_URL}/api/upload`,
    filePath,
    name: field,
    header: token ? { Authorization: `Bearer ${token}` } : {},
  })
  const body = (() => {
    try {
      return JSON.parse(res.data) as (Partial<Envelope<{ url: string } | string>> & { message?: string }) | null
    } catch {
      return null
    }
  })()

  if (res.statusCode >= 200 && res.statusCode < 300) {
    // 后端历史实现返回 { data: "https://..." }（字符串），也有版本包成 { data: { url } }，
    // 两种都认，避免"上传成功却提示上传失败"。
    const data = body?.data
    const url = typeof data === 'string' ? data : data?.url
    if (!url) throw new ApiError(body?.message ?? '上传失败', res.statusCode, 'UPLOAD_FAILED')
    return url
  }

  const message = body?.message ?? `上传失败（${res.statusCode}）`
  if (res.statusCode === 401) {
    clearToken()
    Taro.eventCenter.trigger('auth:expired')
    throw new ApiError('登录已过期，请重新登录', 401, 'UNAUTHORIZED')
  }
  throw new ApiError(message, res.statusCode, 'UPLOAD_FAILED')
}
