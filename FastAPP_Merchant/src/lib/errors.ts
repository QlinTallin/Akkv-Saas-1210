import { ApiError } from '@/api/http'

/**
 * 后端错误 → 给人看的文案。
 *
 * 后端所有错误都是 `{ message, code }`（见 Server src/http.ts 的 errorHandler）：
 * - 业务错误：HttpError/AppError 直接带 code（如 UPLOAD_TOO_LARGE、BAD_FILE_TYPE、STAGE_LOCKED、NOT_STARTED）
 * - 参数错误：ZodError → 400，code=BAD_REQUEST，message 形如「items.0.equipmentId：Too small…」
 * - 未知异常：500，code=INTERNAL，message=「服务器内部错误」
 * - 网络不通：客户端自己抛 status=0 / code=NETWORK（后端根本没收到请求）
 *
 * 以前上传失败只 toast 一句通用话（「上传失败」/「服务器内部错误」），用户没法判断是
 * 图太大、格式不对还是网络问题。这里把 code 原样带出来，配一句可操作的建议。
 */
const UPLOAD_HINT: Record<string, string> = {
  UPLOAD_TOO_LARGE: '这张图超过后端上传上限，换张小一点的图，或让后端调大上传体积限制。',
  BAD_FILE_TYPE: '后端只收 jpg / png / webp（照片）或 pdf / zip（方案）；这个格式换一张试试。',
  NO_FILE: '后端没收到文件，重新选一次再传。',
  BAD_FILE_CONTENT: '文件后缀是图片但内容不是，换一张原图（别改后缀）再试。',
  NETWORK: '手机没连上后端，确认和服务器在同一网络。',
}

/** 通用错误文案：有 code 就带上，方便用户报障、也方便我们查日志 */
export function apiErrorText(e: unknown, fallback = '操作失败，请重试'): string {
  if (e instanceof ApiError) {
    if (e.code && e.code !== 'UNKNOWN' && e.code !== 'HTTP_ERROR') return `${e.message}（${e.code}）`
    return e.message
  }
  if (e instanceof Error && e.message) return e.message
  return fallback
}

/** 上传专用：后端 code 放前面，再配一条针对性的建议 */
export function uploadErrorText(e: unknown): string {
  if (e instanceof ApiError) {
    const hint = UPLOAD_HINT[e.code]
    const head = `[${e.code}] ${e.message}`
    return hint ? `${head}\n${hint}` : head
  }
  if (e instanceof Error && e.message) return e.message
  return '上传失败，请重试'
}
