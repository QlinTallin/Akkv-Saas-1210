/** 统一错误类型：页面只需要判断 message，必要时看 status */
export class ApiError extends Error {
  status: number
  code?: string

  constructor(message: string, status = 0, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }

  /** 未登录 / 登录过期 */
  get isUnauthorized(): boolean {
    return this.status === 401
  }
}

export function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e
  const message = e instanceof Error ? e.message : '网络异常，请稍后重试'
  return new ApiError(message, 0, 'NETWORK')
}
