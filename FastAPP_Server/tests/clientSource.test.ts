import assert from 'node:assert/strict'
import test from 'node:test'
import { isAdminForce, isMobileMerchant, MOBILE_CLIENT_VALUE } from '../src/lib/clientSource'

/** 「拍摄完成」来源闸门：安卓端放行、桌面端拒绝、管理员 force 补录放行 */

test('商家手机端统一头放行', () => {
  assert.equal(isMobileMerchant({ xClient: MOBILE_CLIENT_VALUE }), true)
  // 值大小写、首尾空格都不影响；数组取第一个（Express 头可能合并成数组）
  assert.equal(isMobileMerchant({ xClient: [' Merchant-Mobile '] }), true)
})

test('桌面 / 无来源头拒绝', () => {
  assert.equal(isMobileMerchant({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/131.0' }), false)
  assert.equal(isMobileMerchant({}), false)
  assert.equal(isMobileMerchant({ xClient: 'desktop' }), false)
})

test('旧安卓包 UA 兼容（Capacitor WebView 带 Android）', () => {
  assert.equal(
    isMobileMerchant({
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36',
    }),
    true,
  )
  // 桌面 UA 里出现 Android 字样（极少见）不算：只匹配 \bandroid\b，这里用大小写无关的正则，
  // 但 "Windows NT 10.0; Win64; x64" 不含 Android，用例保证不会误放
  assert.equal(isMobileMerchant({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }), false)
})

test('管理员 force 补录：只认 admin + 明确的 true/1', () => {
  assert.equal(isAdminForce('admin', true), true)
  assert.equal(isAdminForce('admin', '1'), true)
  assert.equal(isAdminForce('admin', 'true'), true)
  // 摄影师不是管理角色，不能补录
  assert.equal(isAdminForce('photographer', true), false)
  assert.equal(isAdminForce('photographer', '1'), false)
  // 模糊值一律不放行（"0"/"yes"/数字 1 以外的字符串）
  assert.equal(isAdminForce('admin', '0'), false)
  assert.equal(isAdminForce('admin', 'yes'), false)
  assert.equal(isAdminForce('admin', undefined), false)
  assert.equal(isAdminForce('admin', 1), false)
})
