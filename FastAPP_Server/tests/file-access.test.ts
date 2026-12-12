import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import express, { type RequestHandler } from 'express'
import sharp from 'sharp'
import { ApiError, errorHandler } from '../src/http'
import { signFileToken, signedFileUrlForId, FILE_TOKEN_TTL_SECONDS } from '../src/lib/fileTokens'
import { watermarkImage } from '../src/lib/watermark'
import type { AuthUser } from '../src/auth'
import { createFilesRouter, createUploadsMiddleware, type FileRow } from '../src/routes/files'

/**
 * 文件出口的安全测试（需求 P1：原图不能裸奔、预览必须带服务端水印）。
 *
 * 这里不连 MySQL：`createFilesRouter` / `createUploadsMiddleware` 的依赖都是可注入的，
 * 用假鉴权中间件 + 假文件表就能把四条路（原图 / 水印预览 / 签名 URL / /uploads 门禁）全部打一遍。
 * 水印本身用真实 sharp 实现，确保断言的是"服务端真的画了字"，而不是 mock 的返回值。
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

type Json = Record<string, any>

const ID_A = 'a'.repeat(26)
const ID_B = 'b'.repeat(26)
const BASE_MS = 1_800_000_000_000

test('file access: 原图鉴权 / 服务端水印 / 短时签名 / /uploads 门禁', async (t) => {
  const work = mkdtempSync(join(tmpdir(), 'file-access-'))
  const cacheDir = join(work, 'cache')
  const uploadsRoot = join(work, 'uploads')
  mkdirSync(join(uploadsRoot, 'public'), { recursive: true })
  mkdirSync(join(uploadsRoot, 'raw', '2026', '12'), { recursive: true })
  mkdirSync(join(uploadsRoot, 'avatars'), { recursive: true })
  writeFileSync(join(uploadsRoot, 'public', 'hello.txt'), 'hello-public')
  writeFileSync(join(uploadsRoot, 'raw', '2026', '12', 'aa.jpg'), 'business-original-bytes')
  writeFileSync(join(uploadsRoot, 'avatars', 'me.png'), 'avatar-bytes')

  // 2000×1200 的原图：水印后应缩到请求宽度，像素与"纯缩放"不同（证明叠了字）
  const source = await sharp({
    create: { width: 2000, height: 1200, channels: 3, background: { r: 51, g: 85, b: 111 } },
  })
    .png()
    .toBuffer()

  const users: Record<string, AuthUser> = {
    'token-u1': { id: 'u1', role: 'customer', photographer: null, phone: '13800000001', isGuest: false },
    'token-u2': { id: 'u2', role: 'customer', photographer: null, phone: '13800000002', isGuest: false },
    'token-p2': { id: 'p2', role: 'photographer', photographer: 'p2', phone: null, isGuest: false },
    'token-admin': { id: 'admin1', role: 'admin', photographer: null, phone: null, isGuest: false },
  }

  const fakeAuth: RequestHandler = (req, _res, next) => {
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')
    const user = m?.[1] ? users[m[1]] : undefined
    if (!user) {
      next(ApiError.unauthorized())
      return
    }
    req.user = user
    next()
  }

  const files: Record<string, FileRow> = {
    [ID_A]: {
      id: ID_A,
      kind: 'retouch',
      name: 'retouch.png',
      url: 'https://cdn.test/uploads/raw/2026/12/aa.jpg',
      order: { id: 'order-a', user_id: 'u1', photographer: 'p1', contact_phone: null },
    },
    [ID_B]: {
      id: ID_B,
      kind: 'retouch',
      name: 'retouch-b.png',
      url: 'https://cdn.test/uploads/raw/2026/12/bb.jpg',
      order: { id: 'order-b', user_id: 'u2', photographer: 'p2', contact_phone: null },
    },
  }

  let nowMs = BASE_MS
  let watermarkCalls = 0

  const app = express()
  app.use(
    '/api/files',
    createFilesRouter({
      requireAuth: fakeAuth,
      loadFile: async (id) => files[id] ?? null,
      readOriginal: async () => source,
      readStorageKey: async () => null,
      watermark: async (input, width) => {
        watermarkCalls += 1
        return watermarkImage(input, { width })
      },
      cacheDir,
      now: () => nowMs,
      secret: 'test-secret',
      publicBase: 'https://cdn.test',
    }),
  )
  app.use(
    '/uploads',
    createUploadsMiddleware({
      uploadsRoot,
      publicSubdir: 'public',
      lookupKey: async (key) => {
        if (key === 'raw/2026/12/aa.jpg') return 'business'
        if (key === 'avatars/me.png') return 'public'
        return 'unknown'
      },
    }),
  )
  app.use(errorHandler)

  const srv = await listen(app)
  t.after(() => srv.close())
  const url = (p: string): string => `${srv.base}${p}`
  const auth = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` })

  await t.test('未登录访问原图 → 401', async () => {
    const res = await fetch(url(`/api/files/${ID_A}`))
    assert.equal(res.status, 401)
  })

  await t.test('别人订单的原图 → 404（不泄露文件是否存在）', async () => {
    const res = await fetch(url(`/api/files/${ID_A}`), { headers: auth('token-u2') })
    assert.equal(res.status, 404)
    const body = (await res.json()) as Json
    assert.equal(body.code, 'FILE_NOT_FOUND')
  })

  await t.test('本人订单的原图 → 200，且返回原始字节', async () => {
    const res = await fetch(url(`/api/files/${ID_A}`), { headers: auth('token-u1') })
    assert.equal(res.status, 200)
    const got = Buffer.from(await res.arrayBuffer())
    assert.deepEqual(got, source)
  })

  await t.test('摄影师能看自己拍的订单原图，管理员全放行', async () => {
    const asP2 = await fetch(url(`/api/files/${ID_B}`), { headers: auth('token-p2') })
    assert.equal(asP2.status, 200)
    const asAdmin = await fetch(url(`/api/files/${ID_B}`), { headers: auth('token-admin') })
    assert.equal(asAdmin.status, 200)
  })

  await t.test('watermarked 返回 JPEG、尺寸 ≤ 请求宽度、且叠了服务端水印', async () => {
    const res = await fetch(url(`/api/files/${ID_A}/watermarked?w=400`))
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type') ?? '', /image\/jpeg/)
    const jpg = Buffer.from(await res.arrayBuffer())
    const meta = await sharp(jpg).metadata()
    assert.equal(meta.format, 'jpeg')
    assert.ok((meta.width ?? 0) <= 400, `width ${meta.width} 应 ≤ 400`)

    // 与"纯缩放"对比：像素必须不同，否则说明服务端根本没画水印
    const plainResize = await sharp(source).resize({ width: meta.width ?? 400 }).jpeg().toBuffer()
    assert.notDeepEqual(jpg, plainResize)
    assert.equal(watermarkCalls, 1)
    assert.ok(existsSync(join(cacheDir, `${ID_A}-400.jpg`)), '水印结果应写进 uploads/cache')
  })

  await t.test('watermarked 第二次请求命中磁盘缓存（不再调 sharp）', async () => {
    const first = await fetch(url(`/api/files/${ID_A}/watermarked?w=400`))
    const firstBytes = Buffer.from(await first.arrayBuffer())
    const before = watermarkCalls
    const second = await fetch(url(`/api/files/${ID_A}/watermarked?w=400`))
    const secondBytes = Buffer.from(await second.arrayBuffer())
    assert.equal(second.status, 200)
    assert.deepEqual(secondBytes, firstBytes)
    assert.equal(watermarkCalls, before, '缓存命中时不应再次调用水印')
  })

  await t.test('watermarked 的 w 参数被收敛到 [100, 1600]', async () => {
    const res = await fetch(url(`/api/files/${ID_A}/watermarked?w=99999`))
    assert.equal(res.status, 200)
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata()
    assert.equal(meta.width, 1600)
  })

  await t.test('未登录不能签发短时原图地址 → 401', async () => {
    const res = await fetch(url(`/api/files/${ID_A}/signed`), { method: 'POST' })
    assert.equal(res.status, 401)
  })

  await t.test('签发短时 URL → 有效期内 200 原图', async () => {
    const res = await fetch(url(`/api/files/${ID_A}/signed`), { method: 'POST', headers: auth('token-u1') })
    assert.equal(res.status, 200)
    const body = (await res.json()) as Json
    const signed = body.data as { url: string; expiresAt: string; exp: number; ttlSeconds: number }
    assert.match(signed.url, /^https:\/\/cdn\.test\/api\/files\/signed\//)
    assert.equal(signed.ttlSeconds, FILE_TOKEN_TTL_SECONDS)
    assert.equal(signed.exp, Math.floor(BASE_MS / 1000) + FILE_TOKEN_TTL_SECONDS)
    assert.equal(new Date(signed.expiresAt).getTime(), signed.exp * 1000)

    const path = new URL(signed.url).pathname
    const got = await fetch(url(path))
    assert.equal(got.status, 200)
    assert.equal(got.headers.get('cache-control'), 'private, max-age=600')
    assert.deepEqual(Buffer.from(await got.arrayBuffer()), source)
  })

  await t.test('篡改签名 → 403 INVALID_SIGNATURE', async () => {
    const signed = signedFileUrlForId(ID_A, {
      mode: 'o',
      nowMs: BASE_MS,
      secret: 'test-secret',
      publicBase: 'https://cdn.test',
    })
    const token = new URL(signed.url).pathname.split('/').pop() ?? ''
    const last = token.slice(-1)
    const tampered = `${token.slice(0, -1)}${last === '0' ? '1' : '0'}`
    const res = await fetch(url(`/api/files/signed/${tampered}`))
    assert.equal(res.status, 403)
    const body = (await res.json()) as Json
    assert.equal(body.code, 'INVALID_SIGNATURE')
  })

  await t.test('过期签名 URL → 410 URL_EXPIRED', async () => {
    const expired = signedFileUrlForId(ID_A, {
      mode: 'o',
      ttlSeconds: FILE_TOKEN_TTL_SECONDS,
      nowMs: BASE_MS - (FILE_TOKEN_TTL_SECONDS + 100) * 1000,
      secret: 'test-secret',
      publicBase: 'https://cdn.test',
    })
    const res = await fetch(url(new URL(expired.url).pathname))
    assert.equal(res.status, 410)
    const body = (await res.json()) as Json
    assert.equal(body.code, 'URL_EXPIRED')
  })

  await t.test('token 里 exp 已过但签名正确也算过期（改成未来 exp 会被签名拦住）', () => {
    const forgedExp = Math.floor(BASE_MS / 1000) + 10_000
    const token = signFileToken({ subject: ID_A, exp: forgedExp, width: 0, mode: 'o' }, 'other-secret')
    const res = fetch(url(`/api/files/signed/${token}`)).then((r) => r.status)
    return res.then((status) => assert.equal(status, 403))
  })

  await t.test('/uploads/<原图路径> 必须 404，public/ 与历史公开素材仍可用', async () => {
    const original = await fetch(url('/uploads/raw/2026/12/aa.jpg'))
    assert.equal(original.status, 404, '业务原图不能被 /uploads 直接下')

    const pub = await fetch(url('/uploads/public/hello.txt'))
    assert.equal(pub.status, 200)
    assert.equal(await pub.text(), 'hello-public')

    const legacyPublic = await fetch(url('/uploads/avatars/me.png'))
    assert.equal(legacyPublic.status, 200)

    const unknown = await fetch(url('/uploads/tmp/whatever.jpg'))
    assert.equal(unknown.status, 404)
  })
})
