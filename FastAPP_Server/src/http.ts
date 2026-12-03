import type { NextFunction, Request, Response } from 'express'
import { ZodError } from 'zod'

/**
 * 统一响应格式 —— 和小程序端 src/api/http.ts 的约定一一对应：
 *   成功：200 { data, meta? }
 *   失败：4xx/5xx { message, code }
 */
export interface Envelope<T> {
  data: T
  meta?: Record<string, unknown>
}

export class ApiError extends Error {
  status: number
  code: string

  constructor(status: number, message: string, code = 'ERROR') {
    super(message)
    this.status = status
    this.code = code
  }

  static badRequest(message: string, code = 'BAD_REQUEST'): ApiError {
    return new ApiError(400, message, code)
  }

  static unauthorized(message = '请先登录', code = 'UNAUTHORIZED'): ApiError {
    return new ApiError(401, message, code)
  }

  static forbidden(message = '没有权限', code = 'FORBIDDEN'): ApiError {
    return new ApiError(403, message, code)
  }

  static notFound(message = '资源不存在', code = 'NOT_FOUND'): ApiError {
    return new ApiError(404, message, code)
  }

  static conflict(message: string, code = 'CONFLICT'): ApiError {
    return new ApiError(409, message, code)
  }
}

export function ok<T>(res: Response, data: T, meta?: Record<string, unknown>): void {
  const body: Envelope<T> = meta ? { data, meta } : { data }
  res.status(200).json(body)
}

export function created<T>(res: Response, data: T): void {
  res.status(201).json({ data })
}

/**
 * 包裹 async 路由：Express 4 不会自动捕获 async 抛错，
 * 少了这层，一个 await 报错就会变成"请求挂住 + 只在控制台留一行"。
 */
export function h(fn: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next)
  }
}

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(ApiError.notFound(`接口不存在：${req.method} ${req.path}`, 'ROUTE_NOT_FOUND'))
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  /**
   * 4xx 一定打一行到控制台，带上 code 与人话原因。
   * 没有这行，线上只能看到「400 PATCH /api/... 6ms」，完全不知道是哪个字段不对 ——
   * 排查全靠猜。日志只在服务端，不返回给前端（前端拿到的是同样的 code/message）。
   */
  const log4xx = (status: number, code: string, message: string): void => {
    if (status >= 400 && status < 500) {
      console.log(`[${status}] ${req.method} ${req.originalUrl} — ${code}: ${message}`)
    }
  }

  if (err instanceof ApiError) {
    log4xx(err.status, err.code, err.message)
    res.status(err.status).json({ message: err.message, code: err.code })
    return
  }
  // zod 校验失败是"请求写错了"，不是服务器故障。不翻译就会变成 500，
  // 前端只能看到"服务器内部错误"，排查时完全不知道哪个字段不对。
  if (err instanceof ZodError) {
    const first = err.issues[0]
    const field = first?.path.join('.') || '参数'
    log4xx(400, 'BAD_REQUEST', `${field}：${first?.message ?? '格式不正确'}`)
    res.status(400).json({
      message: `${field}：${first?.message ?? '格式不正确'}`,
      code: 'BAD_REQUEST',
      issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    })
    return
  }
  const e = err as { message?: string; code?: string }
  // MySQL 常见错误翻译成人话（学习者最容易被这几种卡住）
  if (e?.code === 'ER_DUP_ENTRY') {
    res.status(409).json({ message: '已经存在同样的记录', code: 'DUPLICATE' })
    return
  }
  if (e?.code === 'ER_NO_REFERENCED_ROW_2') {
    res.status(400).json({ message: '关联的数据不存在', code: 'FK_MISSING' })
    return
  }
  if (e?.code === 'ER_WARN_DATA_OUT_OF_RANGE' || e?.code === 'WARN_DATA_TRUNCATED') {
    res.status(400).json({ message: '有字段的值超出数据库允许的范围', code: 'OUT_OF_RANGE' })
    return
  }
  if (e?.code === 'ER_DATA_TOO_LONG') {
    res.status(400).json({ message: '有字段的内容过长', code: 'TOO_LONG' })
    return
  }
  if (e?.code === 'ECONNREFUSED') {
    res.status(503).json({ message: '数据库连接失败，请检查 MySQL 是否启动', code: 'DB_DOWN' })
    return
  }
  console.error('[error]', err)
  // 内网测试环境把真实原因一起带出去。
  // 否则前台只有一句「服务器内部错误」，而真正的 SQL 报错在 NAS 的 docker logs 里，
  // 一轮排查要多花十几分钟——这类时间成本比泄漏一句 message 更贵。
  const body: Record<string, unknown> = { message: '服务器内部错误', code: 'INTERNAL' }
  if (process.env.ALLOW_DEV_LOGIN === '1') {
    body.detail = e?.message ?? String(err)
  }
  res.status(500).json(body)
}
