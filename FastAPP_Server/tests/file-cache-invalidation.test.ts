import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '../src/config'
import { errorHandler } from '../src/http'
import { createFilesRouter, type FileRow } from '../src/routes/files'
import { signedFileUrlForKey } from '../src/lib/fileTokens'
import { clearWatermarkCache, hasWatermarkCache, watermarkCachePath } from '../src/lib/watermarkCache'

/**
 * 审计第三轮第 4 条：水印缓存 / 签名地址在删除 order_files 记录后仍可访问。
 *
 * 修复前：
 *   - `/watermarked` 先看 uploads/cache/<fileId>-<w>.jpg 再看库 —— 删了记录缓存还在，
 *     旧 URL 继续出图；
 *   - `/signed/:token` 对 `k<key>` 型 token 只看对象存储，不查 order_files，
 *     删记录后原图仍可下载。
 * 修复后：
 *   - watermarked 先查 order_files（不存在 → 404 FILE_NOT_FOUND），再读缓存；
 *   - order_files 派生的签名 token 带第 5 段 boundFileId，访问时验记录仍存在且 key 一致；
 *   - 删除文件记录成功后清 `<fileId>-*.jpg` 全部水印缓存。
 *
 * 测试不连 MySQL：createFilesRouter 依赖全部注入，缓存写临时目录后断言 glob。
 */

const SECRET = 'test-file-secret'
const NOW = 1_800_000_000_000
const ID_A = 'a'.repeat(26)
const ID_B = 'b'.repeat(26)
const CACHE = mkdtempSync(join(tmpdir(), 'wm-cache-'))

function storedUrl(key: string): string {
  // 与 keyFromUrl 的 local 驱动反推规则一致：`${publicBase}/uploads/<key>`
  return `${config.publicBase.replace(/\/+$/, '')}/uploads/${key}`
}

function fileRow(id: string, kind: string, name: string, key: string): FileRow {
  return {
    id,
    kind,
    name,
    url: storedUrl(key),
    order: { id: 'o'.repeat(26), user_id: 'u1', photographer: null, contact_phone: '13900000003' },
  }
}

const files = new Map<string, FileRow>()
const watermarkCalls: string[] = []

const deps = {
  requireAuth: (_req: any, _res: any, next: any) => next(),
  loadFile: async (fileId: string) => files.get(fileId) ?? null,
  readOriginal: async (row: FileRow) => (row.id === ID_B ? Buffer.from('original-b') : Buffer.from('original-a')),
  readStorageKey: async (key: string) => (key.endsWith('gone.jpg') ? null : Buffer.from(`stored:${key}`)),
  watermark: async (_input: Buffer, width: number) => {
    watermarkCalls.push(`w=${width}`)
    return Buffer.from(`watermarked:${width}`)
  },
  cacheDir: CACHE,
  now: () => NOW,
  secret: SECRET,
  publicBase: 'http://files.test',
}

function signedPath(key: string, fileId?: string): string {
  const url = signedFileUrlForKey(key, {
    mode: 'o',
    nowMs: NOW,
    secret: SECRET,
    publicBase: 'http://files.test',
    ...(fileId ? { fileId } : {}),
  }).url
  return new URL(url).pathname
}

async function listen(app: ReturnType<typeof express>): Promise<{ base: string; close: () => Promise<void> }> {
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  const addr = server.address() as { port: number }
  return {
    base: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

test('watermarked：删 order_files 记录后 404，未删时命中缓存 200（第 4 条 ①）', async (t) => {
  files.clear()
  files.set(ID_A, fileRow(ID_A, 'photos', 'p.jpg', 'photos/a.jpg'))
  mkdirSync(CACHE, { recursive: true })
  const cachePath = watermarkCachePath(CACHE, ID_A, 800)
  writeFileSync(cachePath, Buffer.from('cached-jpeg'))

  const app = express()
  app.use('/api/files', createFilesRouter(deps))
  app.use(errorHandler)
  const srv = await listen(app)
  try {
    await t.test('未删时命中磁盘缓存：200 且不再调 sharp', async () => {
      watermarkCalls.length = 0
      const res = await fetch(`${srv.base}/api/files/${ID_A}/watermarked`)
      assert.equal(res.status, 200)
      assert.equal(await res.text(), 'cached-jpeg')
      assert.equal(res.headers.get('content-type'), 'image/jpeg')
      assert.deepEqual(watermarkCalls, [])
    })

    await t.test('删记录后：缓存文件还在也 404 FILE_NOT_FOUND（核心修复）', async () => {
      files.delete(ID_A)
      assert.ok(existsSync(cachePath), '前提：缓存文件仍在磁盘（正是修复前的漏洞）')
      const res = await fetch(`${srv.base}/api/files/${ID_A}/watermarked`)
      assert.equal(res.status, 404)
      assert.equal(((await res.json()) as any).code, 'FILE_NOT_FOUND')
    })

    await t.test('恢复记录后缓存仍可命中（只删记录不清缓存也不至于把好图弄丢）', async () => {
      files.set(ID_A, fileRow(ID_A, 'photos', 'p.jpg', 'photos/a.jpg'))
      const res = await fetch(`${srv.base}/api/files/${ID_A}/watermarked`)
      assert.equal(res.status, 200)
      assert.equal(await res.text(), 'cached-jpeg')
    })
  } finally {
    await srv.close()
  }
})

test('signed：order_files 派生的签名地址在删记录后 404，未绑定地址不受影响（第 4 条 ①②）', async (t) => {
  files.clear()
  files.set(ID_A, fileRow(ID_A, 'photos', 'p.jpg', 'photos/a.jpg'))
  const boundPath = signedPath('photos/a.jpg', ID_A)
  const unboundPath = signedPath('photos/a.jpg')

  const app = express()
  app.use('/api/files', createFilesRouter(deps))
  app.use(errorHandler)
  const srv = await listen(app)
  try {
    await t.test('记录存在：绑定 token 200', async () => {
      const res = await fetch(`${srv.base}${boundPath}`)
      assert.equal(res.status, 200)
      assert.equal(await res.text(), 'stored:photos/a.jpg')
    })

    await t.test('删记录后：同一个绑定 token 404 FILE_NOT_FOUND', async () => {
      files.delete(ID_A)
      const res = await fetch(`${srv.base}${boundPath}`)
      assert.equal(res.status, 404)
      assert.equal(((await res.json()) as any).code, 'FILE_NOT_FOUND')
    })

    await t.test('兼容：没有 boundFileId 的旧 token（4 段）仍可用（交付 ZIP/retouch_images 老字段）', async () => {
      const res = await fetch(`${srv.base}${unboundPath}`)
      assert.equal(res.status, 200)
      assert.equal(await res.text(), 'stored:photos/a.jpg')
    })

    await t.test('绑定 token 指向的 key 与记录 URL 不一致 → 404（防借壳）', async () => {
      files.set(ID_B, fileRow(ID_B, 'photos', 'p.jpg', 'photos/b.jpg'))
      const mismatched = signedPath('photos/a.jpg', ID_B)
      const res = await fetch(`${srv.base}${mismatched}`)
      assert.equal(res.status, 404)
      assert.equal(((await res.json()) as any).code, 'FILE_NOT_FOUND')
    })
  } finally {
    await srv.close()
  }
})

test('watermarkCache 工具：按 fileId 清全部宽度缓存，不影响别的文件', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wm-clear-'))
  try {
    for (const [name, body] of [
      [`${ID_A}-400.jpg`, 'a400'],
      [`${ID_A}-800.jpg`, 'a800'],
      [`${ID_A}-1200.jpg`, 'a1200'],
      [`${ID_B}-800.jpg`, 'b800'],
      [`${ID_A}-800.png`, 'not-jpg'],
      ['other.jpg', 'other'],
    ] as const) {
      writeFileSync(join(dir, name), body)
    }
    assert.equal(hasWatermarkCache(dir, ID_A), true)
    assert.equal(hasWatermarkCache(dir, 'c'.repeat(26)), false)

    const removed = clearWatermarkCache(dir, ID_A)
    assert.equal(removed, 3)
    const left = readdirSync(dir).sort()
    // 只剩别的文件 + 非本 fileId 命名的文件
    assert.deepEqual(left, [`${ID_A}-800.png`, `${ID_B}-800.jpg`, 'other.jpg'])
    assert.equal(hasWatermarkCache(dir, ID_A), false)
    assert.equal(hasWatermarkCache(dir, ID_B), true)

    // 幂等 + 目录不存在不抛
    assert.equal(clearWatermarkCache(dir, ID_A), 0)
    assert.equal(clearWatermarkCache(join(dir, 'nope'), ID_A), 0)
    assert.equal(clearWatermarkCache(dir, ''), 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
