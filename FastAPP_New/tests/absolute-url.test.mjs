/**
 * absoluteUrl 纯函数单测（零依赖，直接 `node --test tests/absolute-url.test.mjs` 跑）。
 *
 * 回归背景（真机 P0）：旧逻辑把绝对地址的深路径拼坏了，
 *   raw:      http://192.168.100.249:3000/uploads/t-default/delivery/2026/12/mxbqlyhlahqm29us0odz7hnr.jpg
 *   resolved: http://192.168.100.249:3000/uploads/t-default.yhlahqm29us0odz7hnr.jpg
 * 现在的约定：只要是 http(s):// 绝对地址就原样返回，一个字符都不改。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveAbsoluteUrl } from '../src/lib/absolute-url.ts'

const API_BASE = 'http://192.168.100.249:3000'

test('绝对 http 地址原样返回（深目录不被改写）', () => {
  const raw =
    'http://192.168.100.249:3000/uploads/t-default/delivery/2026/12/mxbqlyhlahqm29us0odz7hnr.jpg'
  assert.equal(resolveAbsoluteUrl(raw, API_BASE), raw)
  assert.equal(resolveAbsoluteUrl(raw, ''), raw)
})

test('绝对 https 地址原样返回，不被 API_BASE 影响', () => {
  const raw = 'https://cdn.example.com/uploads/a/b/c.jpg'
  assert.equal(resolveAbsoluteUrl(raw, API_BASE), raw)
})

test('/uploads/x.jpg 相对路径拼到 API_BASE 后面', () => {
  assert.equal(resolveAbsoluteUrl('/uploads/x.jpg', API_BASE), `${API_BASE}/uploads/x.jpg`)
  assert.equal(resolveAbsoluteUrl('uploads/x.jpg', API_BASE), `${API_BASE}/uploads/x.jpg`)
})

test('//host/x.jpg 协议相对地址按 API_BASE 协议补全', () => {
  assert.equal(resolveAbsoluteUrl('//cdn.example.com/x.jpg', API_BASE), 'http://cdn.example.com/x.jpg')
  assert.equal(
    resolveAbsoluteUrl('//cdn.example.com/x.jpg', 'https://api.example.com'),
    'https://cdn.example.com/x.jpg',
  )
})

test('data: / blob: / wxfile: 本地地址原样返回', () => {
  const dataUrl = 'data:image/png;base64,iVBORw0KGgo='
  assert.equal(resolveAbsoluteUrl(dataUrl, API_BASE), dataUrl)
  assert.equal(resolveAbsoluteUrl('wxfile://tmp_abc.jpg', API_BASE), 'wxfile://tmp_abc.jpg')
})

test('查询串在两种路径下都不丢', () => {
  const absolute = 'http://192.168.100.249:3000/uploads/x.jpg?token=abc&expires=123#frag'
  assert.equal(resolveAbsoluteUrl(absolute, API_BASE), absolute)
  assert.equal(
    resolveAbsoluteUrl('/uploads/x.jpg?token=abc&expires=123', API_BASE),
    `${API_BASE}/uploads/x.jpg?token=abc&expires=123`,
  )
})

test('空地址返回空串', () => {
  assert.equal(resolveAbsoluteUrl('', API_BASE), '')
  assert.equal(resolveAbsoluteUrl(null, API_BASE), '')
  assert.equal(resolveAbsoluteUrl('   ', API_BASE), '')
})
