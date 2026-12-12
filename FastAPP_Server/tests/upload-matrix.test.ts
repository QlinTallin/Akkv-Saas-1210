import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import type { NextFunction, Request, Response } from 'express'
import express from 'express'
import test from 'node:test'
import { config } from '../src/config'
import { ApiError, translateMulterError } from '../src/http'
import { checkUploadFileType, uploadFields } from '../src/routes/misc'

/**
 * 审计附加项：multer 1.4.5-lts.2（5 个 CVE）→ 2.5.0 升级回归。
 *
 * 这里不碰数据库：起一个最小 Express app，只挂真实的 multer 中间件
 * （misc.ts 导出的 uploadFields）+ 真实的内容识别（checkUploadFileType），
 * 用真实 multipart 请求验证升级后上传矩阵不回归：
 *   2 张图 → 200；超大文件 → 413；垃圾内容 → 400；没有文件 → 400。
 */

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

function buildApp(): express.Express {
  const app = express()
  app.post(
    '/api/upload',
    // 假登录：只测上传中间件，不测鉴权（鉴权有单独用例）
    (req: Request, _res: Response, next: NextFunction) => {
      req.user = { id: 'u-test', role: 'photographer', photographer: 'qinglin', phone: '13800000000', isGuest: false }
      next()
    },
    uploadFields,
    (req: Request, res: Response) => {
      const byField = (req.files ?? {}) as Record<string, Express.Multer.File[] | undefined>
      const all = [...(byField.file ?? []), ...(byField.files ?? [])]
      if (!all.length) {
        res.status(400).json({ code: 'NO_FILE' })
        return
      }
      try {
        for (const file of all) checkUploadFileType(file)
      } catch (err) {
        if (err instanceof ApiError) {
          res.status(err.status).json({ code: err.code })
          return
        }
        throw err
      }
      res.json({ data: all.map((f) => f.originalname) })
    },
  )
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const multerError = translateMulterError(err)
    if (multerError) {
      res.status(multerError.status).json({ code: multerError.code })
      return
    }
    if (err instanceof ApiError) {
      res.status(err.status).json({ code: err.code })
      return
    }
    res.status(500).json({ code: 'INTERNAL' })
  })
  return app
}

test('上传矩阵（multer 2.5.0）', async (t) => {
  const server = buildApp().listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const port = (server.address() as AddressInfo).port
  const endpoint = `http://127.0.0.1:${port}/api/upload`
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())))

  async function upload(form: FormData): Promise<{ status: number; body: { code?: string; data?: string[] } }> {
    const res = await fetch(endpoint, { method: 'POST', body: form })
    return { status: res.status, body: (await res.json()) as { code?: string; data?: string[] } }
  }

  await t.test('2 张图 → 200', async () => {
    const form = new FormData()
    form.append('files', new Blob([PNG], { type: 'image/png' }), 'a.png')
    form.append('files', new Blob([PNG], { type: 'image/png' }), 'b.png')
    const { status, body } = await upload(form)
    assert.equal(status, 200)
    assert.deepEqual(body.data, ['a.png', 'b.png'])
  })

  await t.test(`${config.upload.maxMb}MB 上限之上的文件 → 413 FILE_TOO_LARGE`, async () => {
    const form = new FormData()
    // 比配置上限多 1MB，避免依赖具体的 31MB
    const tooBig = Buffer.alloc(config.upload.maxMb * 1024 * 1024 + 1024 * 1024, 0x89)
    form.append('file', new Blob([tooBig], { type: 'image/png' }), 'huge.png')
    const { status, body } = await upload(form)
    assert.equal(status, 413)
    assert.equal(body.code, 'FILE_TOO_LARGE')
  })

  await t.test('垃圾内容（声明 image/png，实际不是图片）→ 400 BAD_FILE_CONTENT', async () => {
    const form = new FormData()
    form.append('file', new Blob([Buffer.from('just plain text, not an image')], { type: 'image/png' }), 'fake.png')
    const { status, body } = await upload(form)
    assert.equal(status, 400)
    assert.equal(body.code, 'BAD_FILE_CONTENT')
  })

  await t.test('声明类型不对（text/plain）→ 400 BAD_FILE_TYPE', async () => {
    const form = new FormData()
    form.append('file', new Blob([Buffer.from('hello')], { type: 'text/plain' }), 'x.txt')
    const { status, body } = await upload(form)
    assert.equal(status, 400)
    assert.equal(body.code, 'BAD_FILE_TYPE')
  })

  await t.test('没有文件 → 400 NO_FILE', async () => {
    const form = new FormData()
    form.append('kind', 'misc')
    const { status, body } = await upload(form)
    assert.equal(status, 400)
    assert.equal(body.code, 'NO_FILE')
  })
})
