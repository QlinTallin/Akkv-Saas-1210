import { createHmac, timingSafeEqual } from 'node:crypto'
import { config } from '../config'

/**
 * 图片短时签名 URL。
 *
 * 为什么需要：原图不能再通过 /uploads 裸奔，但浏览器 <img> / <a> 带不了
 * Authorization 头。给一次性、短时效的能力 URL 是唯二安全又不改前端的做法
 * （另一个是服务端水印预览，见 /api/files/:id/watermarked）。
 *
 * token 结构：base64url(payload) + "." + HMAC-SHA256(payload + 固定盐)
 *   payload = `${subject}.${exp}.${width}.${mode}`
 *     subject：order_files.id（26 位）或 `k` + base64url(对象存储 key)
 *     exp    ：Unix 秒
 *     width  ：水印目标宽度（0 = 不缩放）
 *     mode   ：'w' = 服务端水印（默认，安全）；'o' = 原图（仅下载/交付用）
 *
 * 固定盐是刻意"非随机"的：同一 subject + 同一 exp 得到同一 token，
 * 便于客户端重试、CDN/浏览器缓存，也方便签发表和日志对账。
 */

/** token 有效期：10 分钟（需求：TTL 600s） */
export const FILE_TOKEN_TTL_SECONDS = 600

/** 水印预览默认宽度 / 上限（防止 ?w=100000 让 sharp 把机器打满） */
export const DEFAULT_WATERMARK_WIDTH = 800
export const MAX_WATERMARK_WIDTH = 1600
export const MIN_WATERMARK_WIDTH = 100

const SIGNING_SALT = 'fastapp-file-url-v1'

export type FileTokenMode = 'w' | 'o'

export interface FileTokenPayload {
  /** order_files.id 或 `k<base64url(key)>` */
  subject: string
  /** Unix 秒 */
  exp: number
  /** 水印宽度；0 = 原尺寸 */
  width: number
  mode: FileTokenMode
  /**
   * 绑定来源 order_files.id（审计第 4 条）。
   *
   * 只对「由 order_files 行派生」的 key 签名地址追加（第 5 段）；访问时先确认
   * 这条记录仍存在，删记录后旧链接立刻 404，不会靠对象存储里的残留文件继续可用。
   * 没有来源行的地址（交付 ZIP、retouch_images 老字段、插件下载）不带此段，
   * 老 token（4 段）也继续有效。
   */
  boundFileId?: string
}

export type FileTokenCheck =
  | { ok: true; payload: FileTokenPayload }
  | { ok: false; reason: 'invalid' | 'expired' }

function b64url(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64url')
}

function hmacHex(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(`${payload}.${SIGNING_SALT}`).digest('hex')
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'))
  } catch {
    return false
  }
}

/** 签发 token（payload 的 exp 由调用方给，单位秒） */
export function signFileToken(payload: FileTokenPayload, secret = config.fileSigningSecret): string {
  const parts: Array<string | number> = [payload.subject, payload.exp, payload.width, payload.mode]
  // 只有带来源文件的地址才有第 5 段；不带时历史 token 形状完全不变
  if (payload.boundFileId) parts.push(payload.boundFileId)
  const encoded = b64url(parts.join('.'))
  return `${encoded}.${hmacHex(encoded, secret)}`
}

/** 校验 token：先验签名（篡改 → invalid/403），再验过期（过期 → expired/410） */
export function verifyFileToken(token: string, secret = config.fileSigningSecret, nowMs = Date.now()): FileTokenCheck {
  const dot = token.lastIndexOf('.')
  if (dot <= 0 || dot === token.length - 1) return { ok: false, reason: 'invalid' }
  const encoded = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  if (!safeEqualHex(sig, hmacHex(encoded, secret))) return { ok: false, reason: 'invalid' }

  let raw: string
  try {
    raw = Buffer.from(encoded, 'base64url').toString('utf8')
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  const parts = raw.split('.')
  // 4 段 = 历史/无来源 token；5 段 = 带 boundFileId 的订单文件 token
  if (parts.length !== 4 && parts.length !== 5) return { ok: false, reason: 'invalid' }
  const [subject, expRaw, widthRaw, modeRaw] = parts as [string, string, string, string]
  const exp = Number(expRaw)
  const width = Number(widthRaw)
  if (!subject || !Number.isFinite(exp) || !Number.isFinite(width)) return { ok: false, reason: 'invalid' }
  if (modeRaw !== 'w' && modeRaw !== 'o') return { ok: false, reason: 'invalid' }
  const boundFileId = parts[4]
  if (boundFileId !== undefined && !/^[0-9a-z]{26}$/.test(boundFileId)) return { ok: false, reason: 'invalid' }
  if (exp * 1000 <= nowMs) return { ok: false, reason: 'expired' }
  return { ok: true, payload: { subject, exp, width, mode: modeRaw, ...(boundFileId ? { boundFileId } : {}) } }
}

/** 文件 id → subject */
export function fileSubject(fileId: string): string {
  return fileId
}

/** 对象存储 key → subject（加 k 前缀，和 26 位文件 id 区分开） */
export function storageKeySubject(key: string): string {
  return `k${Buffer.from(key, 'utf8').toString('base64url')}`
}

/** subject 是对象存储 key 时还原出来，否则 null */
export function storageKeyOfSubject(subject: string): string | null {
  if (!subject.startsWith('k')) return null
  try {
    return Buffer.from(subject.slice(1), 'base64url').toString('utf8')
  } catch {
    return null
  }
}

/** 把 URL 查询里的 w 参数收敛到安全范围 */
export function clampWatermarkWidth(raw: unknown): number {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_WATERMARK_WIDTH
  return Math.min(MAX_WATERMARK_WIDTH, Math.max(MIN_WATERMARK_WIDTH, Math.round(n)))
}

export interface SignedFileUrl {
  /** 可直接给浏览器/小程序用的绝对地址 */
  url: string
  /** Unix 秒 */
  exp: number
  /** ISO 时间，方便前端展示与测试断言 */
  expiresAt: string
}

/** 签发面向 order_files.id 的短时地址 */
export function signedFileUrlForId(
  fileId: string,
  opts: { mode?: FileTokenMode; width?: number; ttlSeconds?: number; nowMs?: number; secret?: string; publicBase?: string } = {},
): SignedFileUrl {
  const nowMs = opts.nowMs ?? Date.now()
  const ttl = opts.ttlSeconds ?? FILE_TOKEN_TTL_SECONDS
  const exp = Math.floor(nowMs / 1000) + ttl
  const mode = opts.mode ?? 'w'
  const width = mode === 'w' ? (opts.width ?? DEFAULT_WATERMARK_WIDTH) : 0
  const token = signFileToken({ subject: fileSubject(fileId), exp, width, mode }, opts.secret)
  const base = (opts.publicBase ?? config.publicBase).replace(/\/+$/, '')
  return { url: `${base}/api/files/signed/${token}`, exp, expiresAt: new Date(exp * 1000).toISOString() }
}

/**
 * 签发面向对象存储 key 的短时地址（下载包、旧 URL 兜底）。
 *
 * 传 `fileId` 时把来源 order_files.id 绑进 token（审计第 4 条）：路由会先确认
 * 该文件记录仍存在，删记录后旧签名地址返回 404。
 */
export function signedFileUrlForKey(
  key: string,
  opts: {
    mode?: FileTokenMode
    width?: number
    ttlSeconds?: number
    nowMs?: number
    secret?: string
    publicBase?: string
    /** 来源 order_files.id；有就绑定 */
    fileId?: string
  } = {},
): SignedFileUrl {
  const nowMs = opts.nowMs ?? Date.now()
  const ttl = opts.ttlSeconds ?? FILE_TOKEN_TTL_SECONDS
  const exp = Math.floor(nowMs / 1000) + ttl
  const mode = opts.mode ?? 'o'
  const width = mode === 'w' ? (opts.width ?? DEFAULT_WATERMARK_WIDTH) : 0
  const token = signFileToken(
    { subject: storageKeySubject(key), exp, width, mode, ...(opts.fileId ? { boundFileId: opts.fileId } : {}) },
    opts.secret,
  )
  const base = (opts.publicBase ?? config.publicBase).replace(/\/+$/, '')
  return { url: `${base}/api/files/signed/${token}`, exp, expiresAt: new Date(exp * 1000).toISOString() }
}
