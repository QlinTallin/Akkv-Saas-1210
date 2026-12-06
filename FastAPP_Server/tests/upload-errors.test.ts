import test from 'node:test'
import assert from 'node:assert/strict'
import multer from 'multer'
import { translateMulterError } from '../src/http'
import { config } from '../src/config'

// 真机事故（2026-12-06）：桌面端上传相机原图 11–25MB / 或用错字段名时，
// multer 抛的是普通 Error，errorHandler 兜底成 500 INTERNAL，前端只能显示
// "服务器内部错误"，桌面端串行上传还在第一张失败后中止 → "只能上传一张"。
// 这里锁死：任何 multer 层错误都必须翻译成带 code 的 4xx，不许落到 500。

test('LIMIT_FILE_SIZE → 413 FILE_TOO_LARGE（原来是 500 INTERNAL）', () => {
  const r = translateMulterError(new multer.MulterError('LIMIT_FILE_SIZE'))
  assert.ok(r)
  assert.equal(r.status, 413)
  assert.equal(r.code, 'FILE_TOO_LARGE')
  assert.match(r.message, new RegExp(`单张不能超过 ${config.upload.maxMb}MB`))
})

test('LIMIT_UNEXPECTED_FILE → 400 UNEXPECTED_FIELD 且带出收到的字段名', () => {
  const err = new multer.MulterError('LIMIT_UNEXPECTED_FILE')
  err.field = 'filesx'
  const r = translateMulterError(err)
  assert.ok(r)
  assert.equal(r.status, 400)
  assert.equal(r.code, 'UNEXPECTED_FIELD')
  assert.match(r.message, /filesx/)
  assert.match(r.message, /file/)
  assert.match(r.message, /files/)
})

test('LIMIT_FILE_COUNT → 400 TOO_MANY_FILES', () => {
  const r = translateMulterError(new multer.MulterError('LIMIT_FILE_COUNT'))
  assert.ok(r)
  assert.equal(r.status, 400)
  assert.equal(r.code, 'TOO_MANY_FILES')
})

test('非 multer 错误返回 null（交给 errorHandler 原有分支）', () => {
  assert.equal(translateMulterError(new Error('boom')), null)
  assert.equal(translateMulterError(null), null)
  assert.equal(translateMulterError('string'), null)
})

test('单张上限已从 10MB 提到 30MB（相机直出 11–25MB 必须传得上去）', () => {
  assert.ok(config.upload.maxMb >= 30)
})
