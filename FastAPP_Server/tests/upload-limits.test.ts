import assert from 'node:assert/strict'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express'
import multer from 'multer'
import { errorHandler } from '../src/http'
import { config } from '../src/config'
import {
  checkUploadTotalSize,
  cleanupUploadFiles,
  createAdaptiveUploadStorage,
  createUploadSemaphore,
  type AdaptiveFile,
} from '../src/lib/uploadAdaptive'

/**
 * 上传内存与并发限制（需求 P1）。
 *
 * 用真实的 multer + 真实的 createAdaptiveUploadStorage 走 HTTP：
 *   1. 单次请求总大小 > UPLOAD_MAX_TOTAL_MB → 413 TOTAL_TOO_LARGE
 *   2. 单文件超限 → 413 FILE_TOO_LARGE（沿用 multer 的翻译）
 *   3. 单文件超过流式阈值 → 落临时文件（stats.spooled 计数），请求结束清理
 *   4. 并发信号量排队超时 → 503 TOO_BUSY
 * 测试把"总上限 / 单文件上限 / 流式阈值"调小，避免真的传几十 MB。
 */

async function listen(app: ReturnType<typeof express>): Promise<{ base: string; close: () => Promise<void> }> {
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  const addr = server.address() as { port: number }
  return {
    base: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function flattenFiles(req: Request): Express.Multer.File[] {
  const grouped = req.files as Record<string, Express.Multer.File[]> | undefined
  return grouped ? Object.values(grouped).flat() : []
}

type Json = Record<string, any>

test('upload limits: 总大小 413 / 单文件 413 / 大文件落临时文件 / 并发 503', async (t) => {
  const uploadsRoot = mkdtempSync(join(tmpdir(), 'upload-limits-'))

  const MAX_FILE_BYTES = 4 * 1024 * 1024
  const THRESHOLD_BYTES = 256 * 1024
  const storage = createAdaptiveUploadStorage({
    uploadsRoot,
    thresholdBytes: THRESHOLD_BYTES,
    maxFileBytes: MAX_FILE_BYTES,
  })
  const uploader = multer({
    storage: storage.engine,
    limits: { fileSize: MAX_FILE_BYTES, files: 20 },
  }).fields([
    { name: 'file', maxCount: 20 },
    { name: 'files', maxCount: 20 },
  ])

  // 信号量故意配小：并发 1、排队 150ms 超时
  const semaphore = createUploadSemaphore(1, 150)

  // 路由侧可调的总大小上限（默认取配置；测试里改小以免传 60MB）
  let totalLimitMb = 2
  // 让第一个请求在落盘阶段停住，制造并发排队
  let holdMs = 0
  let notifyStarted: (() => void) | null = null
  let seenTempPaths: string[] = []

  const gate: RequestHandler = (req, res, next) => {
    semaphore
      .acquire()
      .then((release) => {
        let released = false
        const once = (): void => {
          if (released) return
          released = true
          release()
        }
        res.on('finish', once)
        res.on('close', once)
        next()
      })
      .catch(next)
  }

  const app = express()
  app.post('/upload', gate, uploader, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const files = flattenFiles(req)
      seenTempPaths = files
        .map((f) => (f as AdaptiveFile).tempPath)
        .filter((p): p is string => typeof p === 'string' && p.length > 0)
      const marked = files.map((f) => ({ size: (f as AdaptiveFile).size ?? f.size }))
      // 与 src/routes/misc.ts 一致：先验总大小，再落盘
      checkUploadTotalSize(marked, totalLimitMb)
      if (holdMs > 0) {
        notifyStarted?.()
        await delay(holdMs)
      }
      res.json({
        data: {
          count: files.length,
          spooled: storage.stats.spooled,
          buffered: storage.stats.buffered,
        },
      })
    } catch (e) {
      next(e)
    } finally {
      cleanupUploadFiles(flattenFiles(req))
    }
  })
  app.use(errorHandler)

  const srv = await listen(app)
  t.after(() => srv.close())

  const post = (files: Array<{ name: string; bytes: number; field?: string }>): Promise<Response> => {
    const form = new FormData()
    for (const f of files) {
      form.append(f.field ?? 'files', new Blob([Buffer.alloc(f.bytes, 7)], { type: 'image/jpeg' }), f.name)
    }
    return fetch(`${srv.base}/upload`, { method: 'POST', body: form })
  }

  await t.test('单次请求总大小超限 → 413 TOTAL_TOO_LARGE', async () => {
    totalLimitMb = 1
    const res = await post([
      { name: 'a.jpg', bytes: 600 * 1024 },
      { name: 'b.jpg', bytes: 600 * 1024 },
    ])
    assert.equal(res.status, 413)
    const body = (await res.json()) as Json
    assert.equal(body.code, 'TOTAL_TOO_LARGE')
    assert.match(body.message, /超过单次上限 1MB/)
  })

  await t.test('单文件超限 → 413 FILE_TOO_LARGE', async () => {
    totalLimitMb = 60
    const res = await post([{ name: 'huge.jpg', bytes: MAX_FILE_BYTES + 1024 }])
    assert.equal(res.status, 413)
    const body = (await res.json()) as Json
    assert.equal(body.code, 'FILE_TOO_LARGE')
  })

  await t.test('默认总上限来自 UPLOAD_MAX_TOTAL_MB（默认 60）', () => {
    assert.equal(config.upload.totalMaxMb, 60)
    // 直接打工具函数：61MB 超过默认上限，错误码必须是 TOTAL_TOO_LARGE/413
    assert.throws(
      () => checkUploadTotalSize([{ size: 61 * 1024 * 1024 }]),
      (e) => (e as { uploadCode?: string; uploadStatus?: number }).uploadCode === 'TOTAL_TOO_LARGE',
    )
  })

  await t.test('大文件走临时文件，小文件留在内存（计数可观测）', async () => {
    totalLimitMb = 60
    const before = { ...storage.stats }
    const res = await post([
      { name: 'big.jpg', bytes: THRESHOLD_BYTES + 64 * 1024 },
      { name: 'small.jpg', bytes: 1024, field: 'file' },
    ])
    assert.equal(res.status, 200)
    const body = (await res.json()) as Json
    assert.equal(body.data.count, 2)
    assert.ok(storage.stats.spooled > before.spooled, '大文件应走临时文件（spooled 计数 +1）')
    assert.ok(storage.stats.buffered > before.buffered, '小文件应留在内存')
    assert.ok(seenTempPaths.length >= 1, '应记录到临时文件路径')
    assert.ok(existsSync(join(uploadsRoot, 'tmp')), 'uploads/tmp 临时目录应存在')
    for (const p of seenTempPaths) {
      assert.equal(existsSync(p), false, '请求结束后临时文件应被清理')
    }
  })

  await t.test('并发超过信号量且排队超时 → 503 TOO_BUSY', async () => {
    totalLimitMb = 60
    holdMs = 600
    let started: () => void = () => {}
    const firstStarted = new Promise<void>((resolve) => {
      started = resolve
    })
    notifyStarted = started

    const first = post([{ name: 'one.jpg', bytes: 1024 }])
    await firstStarted
    const second = await post([{ name: 'two.jpg', bytes: 1024 }])
    assert.equal(second.status, 503)
    const body = (await second.json()) as Json
    assert.equal(body.code, 'TOO_BUSY')

    const firstRes = await first
    assert.equal(firstRes.status, 200)
    holdMs = 0
    notifyStarted = null
  })

  await t.test('并发释放后可以继续上传（信号量不泄漏）', async () => {
    totalLimitMb = 60
    await delay(50)
    const res = await post([{ name: 'after.jpg', bytes: 1024 }])
    assert.equal(res.status, 200)
    assert.equal(semaphore.active, 0)
    assert.equal(semaphore.waiting, 0)
  })
})
