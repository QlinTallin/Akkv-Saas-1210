import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { requireAuth } from '../auth'
import { config } from '../config'
import { exec, query } from '../db'
import { ApiError, h, ok } from '../http'
import { newId } from '../lib/id'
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

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.upload.maxMb * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    // 图片之外，补录/交付还要传 PDF 与压缩包（计划书、终稿包）
    const okImage = /^image\/(jpe?g|png|webp|gif)$/i.test(file.mimetype)
    const okDoc = /^(application\/pdf|application\/zip|application\/x-zip-compressed)$/i.test(file.mimetype)
    if (!okImage && !okDoc) {
      cb(new Error('只支持 jpg / png / webp / gif / pdf / zip'))
      return
    }
    cb(null, true)
  },
})

miscRouter.post(
  '/upload',
  requireAuth,
  upload.single('file'),
  h(async (req, res) => {
    const file = req.file
    if (!file) throw ApiError.badRequest('没有收到文件（字段名用 file）', 'NO_FILE')
    const kind = parseKind(req.body?.kind)
    const key = buildKey(kind, extOf(file.originalname, file.mimetype))
    await storage().put({ key, body: file.buffer, contentType: file.mimetype })
    const url = await storage().url(key)
    await exec('INSERT INTO uploads (id, user_id, path, url, size) VALUES (?,?,?,?,?)', [
      newId(),
      req.user!.id,
      key,
      url,
      file.size,
    ])
    // 前端 uploadFile() 期望直接拿到一个字符串地址
    ok(res, url)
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
  h(async (req, res) => {
    const input = z
      .object({
        filename: z.string().max(200).optional(),
        contentType: z.string().max(100).optional(),
        kind: z.string().max(20).optional(),
        tenant: z.string().max(32).optional(),
      })
      .parse(req.body ?? {})
    const driver = storage()
    const key = buildKey(parseKind(input.kind), extOf(input.filename, input.contentType), {
      ...(input.tenant ? { tenant: input.tenant } : {}),
    })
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
    }>('SELECT id, title, content, published_at, pinned FROM notices ORDER BY pinned DESC, published_at DESC')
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
    }>('SELECT id, name, category, brand, icon FROM equipment ORDER BY category, sort')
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
