import { Router } from 'express'
import multer from 'multer'
import path from 'node:path'
import { z } from 'zod'
import { requireAuth, requirePhoneBound } from '../auth'
import { config } from '../config'
import { exec, one, query } from '../db'
import { ApiError, h, ok } from '../http'
import { tenantId } from '../lib/tenant'
import { newId } from '../lib/id'
import { assertOwnOrder } from '../lib/ownership'
import { extForFileType, mimeForFileType, sniffFileType, type AllowedFileType } from '../lib/fileType'
import {
  checkUploadTotalSize,
  cleanupUploadFiles,
  createAdaptiveUploadStorage,
  createUploadSemaphore,
  fileBodyForStorage,
  formatUploadLog,
  readFileHead,
} from '../lib/uploadAdaptive'
import { buildKey, extOf, storage } from '../storage'
import type { StorageKind } from '../storage'

export const miscRouter = Router()

// ------------------------------------------------------------
// POST /api/feedback
// ------------------------------------------------------------
miscRouter.post(
  '/feedback',
  requireAuth,
  h(async (req, res) => {
    const input = z
      .object({
        type: z.string().max(32).default('other'),
        content: z.string().min(1, '请填写反馈内容').max(2000),
        contact: z.string().max(64).optional(),
      })
      .parse(req.body)
    await exec('INSERT INTO feedback (id, user_id, type, content, contact) VALUES (?,?,?,?,?)', [
      newId(),
      req.user!.id,
      input.type,
      input.content.trim(),
      input.contact ?? null,
    ])
    ok(res, { ok: true })
  }),
)

// ------------------------------------------------------------
// POST /api/upload —— 图片上传（客片、试修图、现场位置图）
//
// 走 multer 内存 → storage 驱动。切到对象存储后，服务器只是"中转一次"，
// 不再往本地盘写；真正的文件在桶里，扩容不涉及服务器磁盘。
// ------------------------------------------------------------
const KINDS: StorageKind[] = ['photos', 'retouch', 'delivery', 'avatars', 'misc']

function parseKind(raw: unknown): StorageKind {
  const v = String(raw ?? '').trim() as StorageKind
  return KINDS.includes(v) ? v : 'misc'
}

// order_files 的 kind 枚举（见 sql/015 + 018 + 025）。和上面的 StorageKind 不是一回事：
// StorageKind 决定对象存储里的目录，ORDER_FILE_KINDS 决定这条记录在订单里算什么文件。
const ORDER_FILE_KINDS = ['raw', 'retouch', 'final', 'preview', 'plan', 'other', 'reference'] as const
type OrderFileKind = (typeof ORDER_FILE_KINDS)[number]

function parseOrderFileKind(raw: unknown): OrderFileKind {
  const v = String(raw ?? '').trim()
  return (ORDER_FILE_KINDS as readonly string[]).includes(v) ? (v as OrderFileKind) : 'other'
}

// 一次最多 20 张（桌面端"全选导入"一屏的量；更多请分批，multer 会回 TOO_MANY_FILES）
const MAX_UPLOAD_FILES = 20

/** uploads 根目录（与 index.ts / 本地存储驱动保持一致） */
export const uploadsRootDir = path.isAbsolute(config.upload.dir) ? config.upload.dir : path.join(process.cwd(), config.upload.dir)

// 自适应存储：小文件进内存，大文件（> UPLOAD_STREAM_THRESHOLD_MB）边收边写临时文件
const adaptive = createAdaptiveUploadStorage({ uploadsRoot: uploadsRootDir })
export const uploadStorageStats = adaptive.stats

const upload = multer({
  storage: adaptive.engine,
  // 超限由 http.ts 的 translateMulterError 翻译成 413 FILE_TOO_LARGE：
  // 以前这个错误没人接，客户端只看到 500「服务器内部错误」。
  limits: { fileSize: config.upload.maxMb * 1024 * 1024, files: MAX_UPLOAD_FILES },
  // 故意不在 fileFilter 里拒：多图上传时"其中一张类型不对"不该让整批失败。
  // 类型在路由里逐张判定（sniffFileType 只认文件头），单张失败带自己的 code。
})

/**
 * 上传并发闸：进程内最多同时 3 个请求进入上传/落盘阶段，多出来的排队；
 * 排队超过 30s 回 503 TOO_BUSY。放在 multer 之前，避免并发请求先各吃几百 MB 内存。
 */
export const uploadSemaphore = createUploadSemaphore()

const uploadGate: import('express').RequestHandler = (req, res, next) => {
  uploadSemaphore
    .acquire()
    .then((release) => {
      let released = false
      const done = (): void => {
        if (released) return
        released = true
        release()
      }
      res.on('finish', done)
      res.on('close', done)
      next()
    })
    .catch(next)
}

// field 'file'：老客户端（桌面 0.7.1 / 安卓 / 小程序）单张上传的字段名，保持兼容；
// field 'files'：多图一次传，最多 20 张。两条路径都走同一套落盘逻辑。
export const uploadFields = upload.fields([
  { name: 'file', maxCount: 1 },
  { name: 'files', maxCount: MAX_UPLOAD_FILES },
])

/** 并发闸 + multer 的组合中间件（路由挂这个；uploadFields 单独导出给老测试用） */
export const uploadMiddleware: import('express').RequestHandler[] = [uploadGate, uploadFields]

/** 声明类型过滤：客户端把 type 写错（如 text/plain）要在落盘前拒掉；generic 交给文件头判定 */
const DECLARED_OK = /^(image\/(jpe?g|png|webp|gif)|application\/(pdf|zip|x-zip-compressed))$/i
const DECLARED_GENERIC = new Set(['', 'application/octet-stream', 'binary/octet-stream'])

interface UploadContext {
  userId: string
  storageKind: StorageKind
  orderFileKind: OrderFileKind
  orderId: string | null
}

interface StoredUpload {
  name: string
  url: string
  size: number
  orderFileId?: string
}

/**
 * 单张图落盘 —— 单张失败只影响这一张（多图接口会把它收进 errors 数组）。
 * 只信任文件头，不信任客户端声明的 Content-Type / 扩展名。
 */
export function checkUploadFileType(file: { mimetype?: string; buffer?: Buffer; tempPath?: string }): AllowedFileType {
  const declared = (file.mimetype ?? '').toLowerCase()
  if (!DECLARED_GENERIC.has(declared) && !DECLARED_OK.test(declared)) {
    throw new ApiError(400, `不支持的文件类型：${file.mimetype || '未知'}（只支持 jpg / png / webp / gif / pdf / zip）`, 'BAD_FILE_TYPE')
  }
  // 大文件走临时文件时只读文件头 64 字节判定格式，不把 30MB 原图读回内存
  const head = file.buffer ?? readFileHead(file)
  const type = sniffFileType(head)
  if (!type) {
    throw new ApiError(
      400,
      '文件内容不是支持的格式（jpg / png / webp / gif / pdf / zip）',
      'BAD_FILE_CONTENT',
    )
  }
  return type
}

async function persistOneUpload(file: Express.Multer.File, ctx: UploadContext): Promise<StoredUpload> {
  const type = checkUploadFileType(file)
  const key = buildKey(ctx.storageKind, extForFileType(type))
  // 小文件给 Buffer，大文件给临时文件的读流：大图不会整块进内存
  await storage().put({ key, body: fileBodyForStorage(file), contentType: mimeForFileType(type) })
  const url = await storage().url(key)
  await exec('INSERT INTO uploads (id, user_id, path, url, size) VALUES (?,?,?,?,?)', [
    newId(),
    ctx.userId,
    key,
    url,
    file.size,
  ])

  // 带了 orderId 就顺手挂成订单文件（LrC 插件/桌面端上传待选、试修图时用）。
  // fs_name 记「上传时的原始文件名」——摄影师在 LrC 里不改文件名，插件靠它比对。
  let orderFileId: string | undefined
  if (ctx.orderId) {
    orderFileId = newId()
    await exec(
      'INSERT INTO order_files (id, order_id, kind, name, fs_name, url, size, created_by) VALUES (?,?,?,?,?,?,?,?)',
      [
        orderFileId,
        ctx.orderId,
        ctx.orderFileKind,
        file.originalname.slice(0, 160),
        file.originalname.slice(0, 255),
        url,
        file.size,
        ctx.userId,
      ],
    )
  }
  return { name: file.originalname, url, size: file.size, ...(orderFileId ? { orderFileId } : {}) }
}

miscRouter.post(
  '/upload',
  requireAuth,
  // 游客只能浏览：上传（包括往订单里传文件）必须先绑手机号
  requirePhoneBound,
  // 并发闸必须包住 multer：否则 10 个并发请求会先各自把文件收进内存/临时盘再排队
  ...uploadMiddleware,
  h(async (req, res) => {
    const byField = (req.files ?? {}) as Record<string, Express.Multer.File[] | undefined>
    const single = byField.file ?? []
    const many = byField.files ?? []
    const all = [...single, ...many]
    try {
      if (!all.length) {
        throw ApiError.badRequest('没有收到文件（字段名用 file 或 files）', 'NO_FILE')
      }
      // 单文件超限由 multer 的 fileSize 拦（413 FILE_TOO_LARGE，见 http.ts）；
      // 这里再卡一道"单次请求合计"，防止 20×30MB 把内存/带宽打满
      checkUploadTotalSize(all)
      // 'file' 单张 → 保持老契约（data 直接是 URL 字符串）；
      // 'files' 多图 → 返回逐张结果（前端 uploadMany 可据此显示"成功 N 张 / 失败 M 张"）。
      const multiMode = many.length > 0

      // orderId 只解析/鉴权一次，避免 20 张图查 20 次订单
      const orderIdRaw = String(req.body?.orderId ?? '').trim()
      let orderId: string | null = null
      if (orderIdRaw) {
        if (orderIdRaw.length !== 26) throw ApiError.badRequest('orderId 格式不对', 'BAD_ORDER_ID')
        const row = await one<{ id: string; user_id: string; photographer: string }>(
          'SELECT id, user_id, photographer FROM orders WHERE id = ? LIMIT 1',
          [orderIdRaw],
        )
        if (!row) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
        const isMerchant = req.user!.role === 'admin' || req.user!.role === 'photographer'
        if (isMerchant) {
          // 摄影师只能往自己负责的订单里传；以前这里商家直接放行，等于跨摄影师可写
          assertOwnOrder(row, req.user!)
        } else if (row.user_id !== req.user!.id) {
          throw ApiError.forbidden('不能往别人的订单里传文件', 'FORBIDDEN')
        }
        orderId = row.id
      }

      const ctx: UploadContext = {
        userId: req.user!.id,
        storageKind: parseKind(req.body?.kind),
        orderFileKind: parseOrderFileKind(req.body?.fileKind),
        orderId,
      }

      if (!multiMode) {
        const stored = await persistOneUpload(all[0], ctx)
        ok(res, stored.url)
        return
      }

      // 逐张落库：一张失败不影响其它张，errors 里带上每张自己的 code + message
      const files: StoredUpload[] = []
      const errors: { name: string; code: string; message: string }[] = []
      for (const file of all) {
        try {
          files.push(await persistOneUpload(file, ctx))
        } catch (err) {
          const e = err as { code?: string; message?: string }
          errors.push({ name: file.originalname, code: e.code ?? 'UPLOAD_FAILED', message: e.message ?? '上传失败' })
        }
      }
      if (!files.length) {
        throw new ApiError(400, errors[0]?.message ?? '全部文件上传失败', errors[0]?.code ?? 'UPLOAD_FAILED')
      }
      ok(res, { files, errors })
    } finally {
      // 无论成功、部分失败还是抛错，都要清掉大文件留下的临时文件
      cleanupUploadFiles(all)
      if (all.length) console.log(formatUploadLog(all))
    }
  }),
)

// ------------------------------------------------------------
// POST /api/upload/presign —— 直传（对象存储专用）
//
// 客户端拿到 putUrl 后自己 PUT 到桶里，服务器不中转流量。
// 本地盘驱动返回 PRESIGN_UNSUPPORTED，前端应回退到 POST /api/upload。
// ------------------------------------------------------------
miscRouter.post(
  '/upload/presign',
  requireAuth,
  // 直传拿到的是对象存储写地址，属于写操作，游客/未绑手机号一律不给
  requirePhoneBound,
  h(async (req, res) => {
    const input = z
      .object({
        filename: z.string().max(200).optional(),
        contentType: z.string().max(100).optional(),
        kind: z.string().max(20).optional(),
      })
      .parse(req.body ?? {})
    const driver = storage()
    // tenant 不从请求里取：多租户隔离靠登录态，前端能把文件写进任意租户目录等于越权
    const key = buildKey(parseKind(input.kind), extOf(input.filename, input.contentType))
    const putUrl = await driver.presignPut(key, input.contentType ?? 'application/octet-stream')
    if (!putUrl) {
      throw ApiError.badRequest(
        '当前存储驱动不支持直传（STORAGE_DRIVER=local），请改用 POST /api/upload',
        'PRESIGN_UNSUPPORTED',
      )
    }
    ok(res, { key, putUrl, url: await driver.url(key), expiresIn: 600 })
  }),
)

// ------------------------------------------------------------
// GET /api/notices
// ------------------------------------------------------------
miscRouter.get(
  '/notices',
  h(async (_req, res) => {
    const rows = await query<{
      id: string
      title: string
      content: string
      published_at: string
      pinned: number
    }>('SELECT id, title, content, published_at, pinned FROM notices WHERE tenant_id = ? ORDER BY pinned DESC, published_at DESC', [tenantId()])
    ok(
      res,
      rows.map((n) => ({
        id: n.id,
        title: n.title,
        content: n.content,
        publishedAt: n.published_at,
        ...(n.pinned ? { pinned: true } : {}),
      })),
    )
  }),
)

// ------------------------------------------------------------
// GET /api/equipment —— 设备全量（首页只用计数，详情页要全量）
// ------------------------------------------------------------
miscRouter.get(
  '/equipment',
  h(async (_req, res) => {
    const list = await query<{
      id: string
      name: string
      category: string
      brand: string
      icon: string | null
    }>('SELECT id, name, category, brand, icon FROM equipment WHERE tenant_id = ? ORDER BY category, sort', [tenantId()])
    ok(
      res,
      list.map((e) => ({
        id: e.id,
        name: e.name,
        category: e.category,
        brand: e.brand,
        ...(e.icon ? { icon: e.icon } : {}),
      })),
      { total: list.length },
    )
  }),
)
