import { Router, static as serveStatic, type RequestHandler } from 'express'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { config } from '../config'
import { one, query } from '../db'
import { ApiError, h, ok } from '../http'
import { canAccessOrder } from '../lib/ownership'
import {
  FILE_TOKEN_TTL_SECONDS,
  clampWatermarkWidth,
  signedFileUrlForId,
  storageKeyOfSubject,
  verifyFileToken,
  type FileTokenMode,
} from '../lib/fileTokens'
import { isRasterImage, watermarkImage } from '../lib/watermark'
import { watermarkCachePath } from '../lib/watermarkCache'
import { keyFromUrl, storage } from '../storage'

/**
 * 业务图片的安全出口（不改变小程序/Console 的界面结构，只换 URL）。
 *
 * 三条路：
 *   GET  /api/files/:fileId                 原图；必须登录且能看这个订单（401/404）
 *   GET  /api/files/:fileId/watermarked     服务端水印预览；只有 26 位不可猜 id 当口令（`<img>` 直接可用）
 *   POST /api/files/:fileId/signed          原图短时签名地址（10 分钟）
 *   GET  /api/files/signed/:token           校验签名+过期后出原图
 *
 * 另外导出 createUploadsMiddleware() 接管 /uploads：
 *   /uploads/public/**  仍然静态公开（公开素材、头像等）
 *   其它 /uploads/**    一律 404 —— 原图物理上还在 uploads/ 根目录，但 HTTP 层不再暴露；
 *                       旧记录里的老地址由客户端侧换成 /api/files/signed/<token>。
 */

/** 26 位内部文件 id；限制一下，别让路由被随机字符串刷 */
const FILE_ID_RE = /^[0-9a-z]{26}$/

/** 水印缓存目录（uploads/cache/，测试可注入） */
export interface FilesDeps {
  requireAuth: RequestHandler
  /** 按 id 查文件 + 订单归属；找不到返回 null */
  loadFile: (fileId: string) => Promise<FileRow | null>
  /** 读 order_files.url 指向的原图字节 */
  readOriginal: (row: FileRow) => Promise<Buffer | null>
  /** 读对象存储 key 的字节 */
  readStorageKey: (key: string) => Promise<Buffer | null>
  /** 叠水印（默认 sharp；测试注入假实现） */
  watermark: (input: Buffer, width: number) => Promise<Buffer>
  /** 缓存目录 */
  cacheDir: string
  now: () => number
  secret: string
  publicBase: string
}

export interface FileRow {
  id: string
  kind: string
  name: string
  url: string
  order: {
    id: string
    user_id: string | null
    photographer: string
    contact_phone: string | null
  }
}

interface UploadRow {
  id: string
  user_id: string | null
}

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
  zip: 'application/zip',
}

function extOfPath(p: string): string {
  const clean = String(p ?? '').split('?')[0] ?? ''
  const m = /\.([a-z0-9]+)$/i.exec(clean)
  return (m?.[1] ?? '').toLowerCase()
}

function mimeOf(p: string): string {
  return MIME_BY_EXT[extOfPath(p)] ?? 'application/octet-stream'
}

function isAbsoluteUrl(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

function joinBase(dir: string): string {
  return isAbsolute(dir) ? dir : join(process.cwd(), dir)
}

/** 默认：从 order_files join orders 查文件与归属 */
async function defaultLoadFile(fileId: string): Promise<FileRow | null> {
  const row = await one<{
    id: string
    kind: string
    name: string
    url: string
    order_id: string
    user_id: string | null
    photographer: string | null
    contact_phone: string | null
  }>(
    `SELECT f.id, f.kind, f.name, f.url,
            o.id AS order_id, o.user_id, o.photographer, o.contact_phone
       FROM order_files f JOIN orders o ON o.id = f.order_id
      WHERE f.id = ? LIMIT 1`,
    [fileId],
  )
  if (!row) return null
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    url: row.url,
    order: {
      id: row.order_id,
      user_id: row.user_id,
      photographer: row.photographer ?? '',
      contact_phone: row.contact_phone,
    },
  }
}

/**
 * 默认：读原图。
 * - 本地驱动：直接按 key 落盘读；
 * - S3 / 外部地址：用自身存储域名的公开 URL 拉（不跟随任意 URL，避免 SSRF）。
 */
async function defaultReadOriginal(row: FileRow): Promise<Buffer | null> {
  const key = keyFromUrl(row.url)
  if (key) return defaultReadStorageKey(key)
  return null
}

async function defaultReadStorageKey(key: string): Promise<Buffer | null> {
  const s = storage()
  if (s.read) return s.read(key)
  // S3 驱动没有 read()：走它自己的公开地址（同一存储域，安全）
  const url = await s.url(key)
  const origin = url.split('?')[0] ?? ''
  const selfBases = [
    config.publicBase.replace(/\/+$/, ''),
    config.storage.driver === 's3' ? config.storage.s3.publicBase.replace(/\/+$/, '') : `${config.publicBase.replace(/\/+$/, '')}/uploads`,
  ]
  if (!selfBases.some((b) => b && origin.startsWith(`${b}/`))) return null
  const res = await fetch(origin)
  if (!res.ok) return null
  return Buffer.from(await res.arrayBuffer())
}

function defaultDeps(overrides: Partial<FilesDeps>): FilesDeps {
  const uploadsRoot = joinBase(config.upload.dir)
  return {
    requireAuth: (_req, _res, next) => next(),
    loadFile: defaultLoadFile,
    readOriginal: defaultReadOriginal,
    readStorageKey: defaultReadStorageKey,
    watermark: (input, width) => watermarkImage(input, { width }),
    cacheDir: join(uploadsRoot, config.upload.cacheSubdir),
    now: () => Date.now(),
    secret: config.fileSigningSecret,
    publicBase: config.publicBase,
    ...overrides,
  }
}

/** 客户端能加载的预览图：公开（靠不可猜的 26 位 id），且必须真的带服务端水印 */
export function createFilesRouter(overrides: Partial<FilesDeps> = {}): Router {
  const deps = defaultDeps(overrides)
  const router = Router()

  const viewerOf = (req: { user?: { id: string; role: string; photographer: string | null; phone: string | null } }) => {
    const u = req.user
    if (!u) return null
    return { id: u.id, role: u.role as 'admin' | 'merchant' | 'customer', photographer: u.photographer, phone: u.phone }
  }

  async function loadAccessible(
    req: { user?: { id: string; role: string; photographer: string | null; phone: string | null } },
    fileId: string,
  ): Promise<FileRow> {
    const viewer = viewerOf(req)
    if (!viewer) throw ApiError.unauthorized('请先登录')
    if (!FILE_ID_RE.test(fileId)) throw ApiError.notFound('文件不存在', 'FILE_NOT_FOUND')
    const row = await deps.loadFile(fileId)
    // 非本人订单统一 404（不泄露"这个文件存在但你没权限"）
    if (!row || !canAccessOrder(viewer, row.order)) throw ApiError.notFound('文件不存在', 'FILE_NOT_FOUND')
    return row
  }

  function tokenError(reason: 'invalid' | 'expired'): ApiError {
    return reason === 'expired'
      ? new ApiError(410, '链接已过期，请重新获取', 'URL_EXPIRED')
      : new ApiError(403, '签名无效', 'INVALID_SIGNATURE')
  }

  // ---- 短时签名访问（先于 /:fileId，避免被当成 fileId） ----
  router.get(
    '/signed/:token',
    h(async (req, res) => {
      const check = verifyFileToken(String(req.params.token ?? ''), deps.secret, deps.now())
      if (!check.ok) throw tokenError(check.reason)
      const { subject, width, mode, boundFileId } = check.payload

      const key = storageKeyOfSubject(subject)
      if (key) {
        // 审计第 4 条：由 order_files 行派生的签名地址，必须先确认记录还在。
        // 否则删掉 order_files 后，只要对象存储里的文件还在，旧签名 URL 就一直能取到原图。
        if (boundFileId) {
          const bound = await deps.loadFile(boundFileId)
          if (!bound || keyFromUrl(bound.url) !== key) throw ApiError.notFound('文件不存在', 'FILE_NOT_FOUND')
        }
        const body = await deps.readStorageKey(key)
        if (!body) throw ApiError.notFound('文件不存在', 'FILE_NOT_FOUND')
        const contentType = mimeOf(key)
        if (mode === 'w' && isRasterImage(contentType, key)) {
          const jpg = await deps.watermark(body, width || 800)
          res.type('image/jpeg').set('Cache-Control', 'private, max-age=600').send(jpg)
          return
        }
        res.type(contentType).set('Cache-Control', 'private, max-age=600').send(body)
        return
      }

      const row = await deps.loadFile(subject)
      if (!row) throw ApiError.notFound('文件不存在', 'FILE_NOT_FOUND')
      const body = await deps.readOriginal(row)
      if (!body) throw ApiError.notFound('文件不存在', 'FILE_NOT_FOUND')
      const contentType = mimeOf(row.name || row.url)
      if (mode === 'w' && isRasterImage(contentType, row.name || row.url)) {
        const jpg = await deps.watermark(body, width || 800)
        res.type('image/jpeg').set('Cache-Control', 'private, max-age=600').send(jpg)
        return
      }
      res.type(contentType).set('Cache-Control', 'private, max-age=600').send(body)
    }),
  )

  // ---- 预览：服务端水印 + 磁盘缓存 ----
  router.get(
    '/:fileId/watermarked',
    h(async (req, res) => {
      const fileId = String(req.params.fileId ?? '')
      if (!FILE_ID_RE.test(fileId)) throw ApiError.notFound('文件不存在', 'FILE_NOT_FOUND')
      const width = clampWatermarkWidth(req.query.w)
      // 审计第 4 条：先查 order_files 记录，再读磁盘缓存。
      // 旧实现先看缓存 —— 删了记录之后旧 URL 还能命中缓存继续出图，等于没删干净。
      const row = await deps.loadFile(fileId)
      if (!row) throw ApiError.notFound('文件不存在', 'FILE_NOT_FOUND')
      const contentType = mimeOf(row.name || row.url)
      if (!isRasterImage(contentType, row.name || row.url)) {
        throw new ApiError(415, '该文件不是图片，无法生成水印预览', 'NOT_AN_IMAGE')
      }

      const cachePath = watermarkCachePath(deps.cacheDir, fileId, width)
      if (existsSync(cachePath)) {
        res.type('image/jpeg').set('Cache-Control', 'public, max-age=86400').send(readFileSync(cachePath))
        return
      }

      const body = await deps.readOriginal(row)
      if (!body) throw ApiError.notFound('文件不存在', 'FILE_NOT_FOUND')

      let jpg: Buffer
      try {
        jpg = await deps.watermark(body, width)
      } catch {
        // HEIC 等 sharp 解不了的格式：给明确的 422，不要掉 500
        throw new ApiError(422, '该图片格式暂不支持在线预览，请下载原图', 'UNSUPPORTED_IMAGE')
      }
      try {
        mkdirSync(deps.cacheDir, { recursive: true })
        writeFileSync(cachePath, jpg)
      } catch {
        // 缓存写失败不影响本次返回
      }
      res.type('image/jpeg').set('Cache-Control', 'public, max-age=86400').send(jpg)
    }),
  )

  // ---- 原图：必须登录 + 订单归属 ----
  router.get(
    '/:fileId',
    deps.requireAuth,
    h(async (req, res) => {
      const fileId = String(req.params.fileId ?? '')
      if (!FILE_ID_RE.test(fileId)) throw ApiError.notFound('文件不存在', 'FILE_NOT_FOUND')
      const row = await loadAccessible(req, fileId)
      const body = await deps.readOriginal(row)
      if (!body) throw ApiError.notFound('文件不存在', 'FILE_NOT_FOUND')
      res.type(mimeOf(row.name || row.url)).set('Cache-Control', 'private, max-age=60').send(body)
    }),
  )

  // ---- 签发短时原图地址 ----
  router.post(
    '/:fileId/signed',
    deps.requireAuth,
    h(async (req, res) => {
      const fileId = String(req.params.fileId ?? '')
      const row = await loadAccessible(req, fileId)
      const mode: FileTokenMode = 'o'
      const signed = signedFileUrlForId(row.id, {
        mode,
        ttlSeconds: FILE_TOKEN_TTL_SECONDS,
        nowMs: deps.now(),
        secret: deps.secret,
        publicBase: deps.publicBase,
      })
      ok(res, {
        url: signed.url,
        expiresAt: signed.expiresAt,
        exp: signed.exp,
        ttlSeconds: FILE_TOKEN_TTL_SECONDS,
      })
    }),
  )

  return router
}

/**
 * /uploads 门禁：只放行 public/ 子目录与历史公开素材，业务图（order_files）一律 404。
 *
 * 为什么还要查库：老版本把 `uploads/{kind}/{yyyy}/{mm}/{id}.jpg` 直接暴露，
 * 这些地址可能留在聊天记录/旧页面里。不能简单按路径猜（avatars/ 可以公开，
 * photos/ 必须私有），所以用一次 DB 查询精确判定。查询结果带 5 分钟缓存。
 */
export interface UploadsMiddlewareDeps {
  uploadsRoot: string
  publicSubdir: string
  /** 'business' = 见不得人 → 404；'public' = 可公开（旧头像等） */
  lookupKey: (key: string) => Promise<'business' | 'public' | 'unknown'>
}

const UPLOAD_LOOKUP_TTL_MS = 5 * 60 * 1000

async function defaultLookupKey(key: string): Promise<'business' | 'public' | 'unknown'> {
  const escaped = key.replace(/[\\%_]/g, (c) => `\\${c}`)
  const inFiles = await query<{ id: string }>('SELECT id FROM order_files WHERE url LIKE ? LIMIT 1', [`%/${escaped}`])
  if (inFiles.length > 0) return 'business'
  const inUploads = await query<{ id: string }>('SELECT id FROM uploads WHERE path = ? LIMIT 1', [key])
  if (inUploads.length > 0) return 'public'
  return 'unknown'
}

export function createUploadsMiddleware(overrides: Partial<UploadsMiddlewareDeps> = {}): RequestHandler {
  const deps: UploadsMiddlewareDeps = {
    uploadsRoot: joinBase(config.upload.dir),
    publicSubdir: 'public',
    lookupKey: defaultLookupKey,
    ...overrides,
  }
  const cache = new Map<string, { verdict: 'business' | 'public' | 'unknown'; at: number }>()

  const lookup = async (key: string): Promise<'business' | 'public' | 'unknown'> => {
    const hit = cache.get(key)
    if (hit && Date.now() - hit.at < UPLOAD_LOOKUP_TTL_MS) return hit.verdict
    const verdict = await deps.lookupKey(key)
    cache.set(key, { verdict, at: Date.now() })
    return verdict
  }

  const publicPrefix = `/${deps.publicSubdir.replace(/^\/+|\/+$/g, '')}/`
  const publicStatic = serveStatic(join(deps.uploadsRoot, deps.publicSubdir), { index: false, maxAge: '7d' })
  const legacyStatic = serveStatic(deps.uploadsRoot, { index: false, maxAge: '7d' })

  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    let pathname = req.path
    try {
      pathname = decodeURIComponent(req.path)
    } catch {
      return res.status(404).end()
    }
    if (pathname.includes('\0') || pathname.includes('..')) return res.status(404).end()
    const key = pathname.replace(/^\/+/, '')
    if (!key) return res.status(404).end()
    if (key.startsWith(publicPrefix.slice(1))) {
      // 把 /public/xxx 重写成 /xxx 再交给 public/ 的静态服务
      req.url = pathname.slice(publicPrefix.length - 1)
      return publicStatic(req, res, next)
    }

    // 历史公开素材（uploads 表里的老记录、头像等）继续放行，避免老页面突然裂图
    lookup(key)
      .then((verdict) => {
        if (verdict === 'public') return legacyStatic(req, res, next)
        res.status(404).end()
      })
      .catch(() => res.status(404).end())
  }
}
