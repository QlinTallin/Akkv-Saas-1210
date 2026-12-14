import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * 审计第三轮第 4 条 ②：删除文件记录的接口要在事务提交后清掉该 fileId 的所有水印缓存。
 *
 * 这是端到端测试：真跑 `DELETE /api/admin/orders/:id/files/:fileId`（adminRouter）+
 * 内存假库（tests/support/fakeDb），缓存目录指向临时目录，断言删除后
 * `<fileId>-*.jpg` 一个不剩、别的文件缓存不受影响。
 *
 * 注意：config 是模块级读 env 的，所以 UPLOAD_DIR / UPLOAD_CACHE_DIR 必须在
 * require 任何业务模块之前设置 —— 本文件顶部不静态 import 业务代码。
 */

test('删除文件记录：事务提交后清空该 fileId 的水印缓存（第 4 条 ②）', async () => {
  const work = mkdtempSync(join(tmpdir(), 'del-cache-'))
  const uploadsRoot = join(work, 'uploads')
  const cacheDir = join(uploadsRoot, 'cache')
  mkdirSync(cacheDir, { recursive: true })
  process.env.UPLOAD_DIR = uploadsRoot
  process.env.UPLOAD_CACHE_DIR = 'cache'
  process.env.PUBLIC_BASE = 'http://test.local'
  process.env.STORAGE_DRIVER = 'local'

  const FILE_ID = 'f'.repeat(26)
  const OTHER_ID = 'e'.repeat(26)
  const ORDER_ID = 'o'.repeat(26)

  // 缓存：本文件两个宽度 + 另一个文件一个宽度
  for (const name of [`${FILE_ID}-400.jpg`, `${FILE_ID}-800.jpg`, `${OTHER_ID}-800.jpg`]) {
    writeFileSync(join(cacheDir, name), 'x')
  }

  // 先装假库，再 require 业务模块（模块加载时拿到的 src/db 就是假的）
  const { installFakeDb } = require('./support/fakeDb') as typeof import('./support/fakeDb')
  const storedUrl = `http://test.local/uploads/photos/a.jpg`
  const db = installFakeDb({
    users: {} as Record<string, any>,
    orders: { [ORDER_ID]: { id: ORDER_ID, photographer: null, download_url: storedUrl } } as Record<string, any>,
    order_files: { [FILE_ID]: { id: FILE_ID, order_id: ORDER_ID, url: storedUrl, kind: 'photos' } } as Record<string, any>,
  })
  const logs: Array<{ action: string; orderId: string }> = []

  db.on(/FROM users WHERE id = \? LIMIT 1/, (_sql, params) => {
    const row = db.state.users[params[0] as string]
    return row ? [row] : []
  })
  db.state.users.admin1 = {
    id: 'admin1',
    role: 'admin',
    photographer: null,
    phone: null,
    is_guest: 0,
    disabled: 0,
  }
  db.on(/FROM orders WHERE id = \? AND tenant_id = \? LIMIT 1/, (_sql, params) => {
    const row = db.state.orders[params[0] as string]
    return row ? [row] : []
  })
  db.on(/SELECT id, url, kind FROM order_files WHERE id = \? AND order_id = \? LIMIT 1/, (_sql, params) => {
    const row = db.state.order_files[params[0] as string]
    return row && row.order_id === params[1] ? [row] : []
  })
  db.on(/DELETE FROM order_files WHERE id = \?/, (_sql, params) => {
    delete db.state.order_files[params[0] as string]
    return { affectedRows: 1 }
  })
  db.on(/UPDATE orders SET download_url = NULL WHERE id = \?/, (_sql, params) => {
    if (db.state.orders[params[0] as string]) db.state.orders[params[0] as string].download_url = null
    return { affectedRows: 1 }
  })
  db.on(/INSERT INTO order_logs/, (_sql, params) => {
    logs.push({ action: String(params[2]), orderId: String(params[1]) })
    return { affectedRows: 1 }
  })

  const { adminRouter } = require('../src/routes/admin') as typeof import('../src/routes/admin')
  const { signToken } = require('../src/auth') as typeof import('../src/auth')
  const { errorHandler } = require('../src/http') as typeof import('../src/http')

  const app = express()
  app.use(express.json())
  app.use('/api/admin', adminRouter)
  app.use(errorHandler)
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  try {
    const token = signToken({ id: 'admin1', role: 'admin', photographer: null, phone: null, isGuest: false })
    const res = await fetch(`${base}/api/admin/orders/${ORDER_ID}/files/${FILE_ID}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${token}` },
    })
    assert.equal(res.status, 200)

    // ① 记录删了、交付链接清空、日志写了、事务提交
    assert.equal(db.state.order_files[FILE_ID], undefined)
    assert.equal(db.state.orders[ORDER_ID].download_url, null)
    assert.ok(logs.some((l) => l.action === 'file_remove' && l.orderId === ORDER_ID), '应写 file_remove 日志')
    assert.ok(logs.some((l) => l.action === 'download_url_cleared'), '删的是交付链接时应写清理日志')
    assert.equal(db.txCounts.committed, 1)
    assert.equal(db.txCounts.rolledBack, 0)

    // ② 该 fileId 的水印缓存 glob 为空；别的文件缓存不受影响
    const left = readdirSync(cacheDir).sort()
    assert.deepEqual(left, [`${OTHER_ID}-800.jpg`])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    rmSync(work, { recursive: true, force: true })
  }
})
