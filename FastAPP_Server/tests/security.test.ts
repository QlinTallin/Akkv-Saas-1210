import assert from 'node:assert/strict'
import test from 'node:test'
import { requirePhoneBound } from '../src/auth'
import { config, devLoginEnabled } from '../src/config'
import { ApiError } from '../src/http'
import { sniffFileType } from '../src/lib/fileType'
import { manualOrderValues } from '../src/lib/manualOrder'
import {
  allowedFileUrlBases,
  assertSafeExportTarget,
  assertStoredFileUrl,
  isPrivateIp,
  parseHttpUrl,
} from '../src/lib/net'
import { assertOwnOrder, assertPhotographerScope } from '../src/lib/ownership'
import { permForPath } from '../src/lib/permGuard'
import { consumePreviewCode, issuePreviewCode, issuePreviewSession, previewSessionToken } from '../src/lib/previewCode'
import { FixedWindowLimiter, FailureLock } from '../src/lib/rateLimit'

/**
 * 这批用例对应的是一轮静态审计发现的真实漏洞（SSRF / 默认开后门 / 越权 /
 * 补录订单归属错误 / 游客能写）。每条都先断言"以前会错"的输入现在会被拒。
 */

// ------------------------------------------------------------
// P0-2 开发登录默认关闭
// ------------------------------------------------------------
test('devLogin：默认关闭，只有显式 DEV_LOGIN=1 才开启', () => {
  assert.equal(devLoginEnabled({}), false)
  assert.equal(devLoginEnabled({ DEV_LOGIN: '' }), false)
  assert.equal(devLoginEnabled({ DEV_LOGIN: '0' }), false)
  assert.equal(devLoginEnabled({ DEV_LOGIN: '1' }), true)
  // 真实进程环境（.env 里本地开发显式写了 1）也必须是布尔值
  assert.equal(typeof config.devLogin, 'boolean')
})

// ------------------------------------------------------------
// P0-1 SSRF：写入时校验 order_files.url
// ------------------------------------------------------------
test('SSRF 写入校验：只收本服务 / 对象存储公开前缀，拒绝 file:// data: 与内网', () => {
  const base = allowedFileUrlBases()[0]!
  assert.doesNotThrow(() => assertStoredFileUrl(`${base}/uploads/t-default/photos/a.jpg`))

  // 非 http(s) 协议
  for (const bad of ['file:///etc/passwd', 'data:text/plain;base64,QQ==', 'javascript:alert(1)']) {
    assert.throws(() => assertStoredFileUrl(bad), (e: unknown) => (e as ApiError).code === 'BAD_FILE_URL')
  }
  // 字面量内网地址：即使协议是 http 也要按内网单拒
  for (const inner of [
    'http://127.0.0.1:3000/uploads/a.jpg',
    'http://10.0.0.8/a.jpg',
    'http://172.16.3.4/a.jpg',
    'http://192.168.1.10/a.jpg',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]:3000/uploads/a.jpg',
    'http://[fc00::1]/a.jpg',
  ]) {
    assert.throws(() => assertStoredFileUrl(inner), (e: unknown) => (e as ApiError).code === 'FILE_URL_INTERNAL')
  }
  // 外部公网域名也不收：写入必须是白名单前缀（否则导出时还得再信任外部站）
  assert.throws(
    () => assertStoredFileUrl('https://picsum.photos/seed/a/750/1000'),
    (e: unknown) => (e as ApiError).code === 'FILE_URL_NOT_ALLOWED',
  )
})

test('SSRF 导出校验：解析后的目标禁内网，但本服务自身 origin 放行', async () => {
  // 本地上传就是走自己的 /uploads，必须能用
  const self = await assertSafeExportTarget(`${config.publicBase}/uploads/t-default/photos/a.jpg`)
  assert.equal(self.origin, new URL(config.publicBase).origin)

  // 协议过滤：非 http(s) 一律不是合法地址（后面导出校验据此 400）
  assert.equal(parseHttpUrl('file:///etc/passwd'), null)
  assert.equal(parseHttpUrl('data:text/plain;base64,QQ=='), null)
  assert.ok(parseHttpUrl('http://example.com/a') instanceof URL)
  await assert.rejects(async () => assertSafeExportTarget('file:///etc/passwd'), (e: unknown) => (e as ApiError).code === 'BAD_EXPORT_URL')
  await assert.rejects(async () => assertSafeExportTarget('http://127.0.0.1:9999/x'), (e: unknown) => (e as ApiError).code === 'EXPORT_BLOCKED')
  await assert.rejects(async () => assertSafeExportTarget('http://10.1.2.3/x'), (e: unknown) => (e as ApiError).code === 'EXPORT_BLOCKED')
  await assert.rejects(async () => assertSafeExportTarget('http://169.254.169.254/latest/meta-data/'), (e: unknown) => (e as ApiError).code === 'EXPORT_BLOCKED')
  await assert.rejects(async () => assertSafeExportTarget('http://[::1]/x'), (e: unknown) => (e as ApiError).code === 'EXPORT_BLOCKED')

  // 内网网段判定（含运营商 NAT / IPv4-mapped IPv6）
  for (const ip of ['127.0.0.1', '10.0.0.1', '172.31.255.255', '192.168.0.1', '169.254.1.1', '100.64.0.1', '::1', 'fc00::1', '::ffff:127.0.0.1']) {
    assert.equal(isPrivateIp(ip), true, `${ip} 应判为内网`)
  }
  for (const ip of ['8.8.8.8', '203.0.113.7']) {
    assert.equal(isPrivateIp(ip), false, `${ip} 应判为公网`)
  }
})

// ------------------------------------------------------------
// P0-3 权限守卫：未登记的写操作默认拒绝
// ------------------------------------------------------------
test('permGuard：写操作默认拒绝，已登记路径映射到正确权限点', () => {
  assert.deepEqual(permForPath('PUT', '/windows'), { permission: 'schedule:write' })
  assert.deepEqual(permForPath('POST', '/orders'), { permission: 'order:write' })
  assert.deepEqual(permForPath('GET', '/stats'), { permission: 'finance:read' })
  assert.deepEqual(permForPath('DELETE', '/photos/abc'), { permission: 'content:write' })
  assert.deepEqual(permForPath('POST', '/staff'), { permission: 'staff:write' })

  // 没登记的写接口：以前 return next() 直接放行，现在默认拒绝
  assert.deepEqual(permForPath('POST', '/some-new-dangerous-endpoint'), { deny: true })
  assert.deepEqual(permForPath('PATCH', '/not-registered'), { deny: true })
  // 没登记的读接口不拦（读不是本次审计的默认拒绝目标）
  assert.equal(permForPath('GET', '/some-read-endpoint'), null)
})

test('归属校验：windows / 建单 只能操作自己的摄影师', () => {
  assert.doesNotThrow(() => assertPhotographerScope({ role: 'photographer', photographer: 'qinglin' }, 'qinglin'))
  assert.throws(
    () => assertPhotographerScope({ role: 'photographer', photographer: 'qinglin' }, 'xiaqi'),
    (e: unknown) => (e as ApiError).status === 403 && (e as ApiError).code === 'NOT_YOUR_PHOTOGRAPHER',
  )
  // 店长（admin）可以代任意摄影师操作
  assert.doesNotThrow(() => assertPhotographerScope({ role: 'admin', photographer: null }, 'xiaqi'))

  const order = { photographer: 'qinglin' }
  assert.doesNotThrow(() => assertOwnOrder(order, { role: 'photographer', photographer: 'qinglin' }))
  assert.throws(
    () => assertOwnOrder(order, { role: 'photographer', photographer: 'xiaqi' }),
    (e: unknown) => (e as ApiError).status === 403,
  )
  // 极老数据里 photographer 为空的账号不能因此裸奔（以前这里直接放行）
  assert.throws(
    () => assertOwnOrder(order, { role: 'photographer', photographer: null }),
    (e: unknown) => (e as ApiError).code === 'NOT_YOUR_ORDER',
  )
  assert.doesNotThrow(() => assertOwnOrder(order, { role: 'admin', photographer: null }))
})

// ------------------------------------------------------------
// P0-4 补录订单 user_id：必须写客户，不是操作人
// ------------------------------------------------------------
test('补录订单：INSERT 参数里 user_id 是 resolveOrderOwner 的客户，不是商家自己', () => {
  const values = manualOrderValues({
    orderId: 'o'.repeat(26),
    orderNo: 'NO1',
    userId: 'customer-000000000000000001',
    photographer: 'qinglin',
    status: 'pending_deposit',
    serviceType: 'zhengpian',
    packageId: null,
    packageName: '正片',
    packagePrice: 23800,
    guestCount: 1,
    totalAmount: 23800,
    depositAmount: 7140,
    balanceAmount: 16660,
    paidAmount: 0,
    date: '2026-12-20',
    slotStart: '10:00',
    slotEnd: '12:00',
    durationMin: 120,
    bufferMin: 30,
    locationType: 'outdoor',
    locationDetail: '公园',
    contactName: '小明',
    contactPhone: '13800000000',
    note: '商家手工建单',
    backfill: 1,
    backfillBy: 'operator-0000000000000001',
  })
  // 与 INSERT INTO orders 的列顺序一致：id, order_no, user_id, ...
  assert.equal(values.length, 26)
  assert.equal(values[0], 'o'.repeat(26))
  assert.equal(values[1], 'NO1')
  assert.equal(values[2], 'customer-000000000000000001', 'user_id 列必须是客户')
  assert.equal(values[3], 'qinglin')
  assert.equal(values[25], 'operator-0000000000000001', 'backfill_by 才是操作人')
})

// ------------------------------------------------------------
// P1-5 上传魔数 + P1-3 游客禁止写
// ------------------------------------------------------------
test('上传：只认文件头，假装 image/jpeg 的文本文件会被拒', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46])
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
  const gif = Buffer.from('GIF89a........', 'ascii')
  const pdf = Buffer.from('%PDF-1.7\n...', 'ascii')
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])
  const webp = Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 ', 'ascii')])

  assert.equal(sniffFileType(jpeg), 'jpg')
  assert.equal(sniffFileType(png), 'png')
  assert.equal(sniffFileType(gif), 'gif')
  assert.equal(sniffFileType(pdf), 'pdf')
  assert.equal(sniffFileType(zip), 'zip')
  assert.equal(sniffFileType(webp), 'webp')
  // 关键：扩展名/mimetype 说是 jpg 也没用，内容不是就不是
  assert.equal(sniffFileType(Buffer.from('<?php system($_GET[1]); ?>')), null)
  assert.equal(sniffFileType(Buffer.from('<html><script>alert(1)</script></html>')), null)
})

test('游客（未绑手机号）不能下单 / 上传：403 LOGIN_REQUIRED', () => {
  // Express 中间件通过 next(err) 交错误，不直接 throw
  const run = (user: unknown): ApiError | null => {
    let captured: ApiError | null = null
    requirePhoneBound({ user } as never, {} as never, ((err?: unknown) => {
      captured = (err as ApiError) ?? null
    }) as never)
    return captured
  }
  // 游客账号被拒
  const guestErr = run({ id: 'u1', role: 'customer', photographer: null, phone: null, isGuest: true })
  assert.ok(guestErr, '游客必须被拒绝')
  assert.equal(guestErr.status, 403)
  assert.equal(guestErr.code, 'LOGIN_REQUIRED')
  assert.ok(guestErr.message.includes('绑定手机号'), '文案必须引导绑手机号')

  // 已绑手机号的正式客户放行
  assert.equal(run({ id: 'u2', role: 'customer', photographer: null, phone: '13800000000', isGuest: false }), null)
  // 商家账号不经过这条（后台有自己的一套权限）
  assert.equal(run({ id: 'u3', role: 'photographer', photographer: 'qinglin', phone: null, isGuest: false }), null)
})

// ------------------------------------------------------------
// P1-9 预览短效码：5 分钟、一次性、会话码可复用
// ------------------------------------------------------------
test('预览码：短效一次性，会话码可复用，过期即失效', () => {
  const token = 'jwt-for-test'
  const code = issuePreviewCode(token)
  assert.equal(consumePreviewCode(code), token)
  // 用后即焚：第二次拿到的是空
  assert.equal(consumePreviewCode(code), null)
  // 过期（5 分钟 TTL）后失效：发码时间拨到 6 分钟前
  const expired = issuePreviewCode(token, Date.now() - 6 * 60_000)
  assert.equal(consumePreviewCode(expired, Date.now()), null)

  const session = issuePreviewSession(token)
  assert.equal(previewSessionToken(session), token)
  assert.equal(previewSessionToken(session), token)
  assert.equal(previewSessionToken('not-a-code'), null)
})

// ------------------------------------------------------------
// P1-7 限流：游客登录按 IP / 平台登录失败锁定
// ------------------------------------------------------------
test('限流：固定窗口与失败锁定', () => {
  const limiter = new FixedWindowLimiter(2, 1000)
  assert.equal(limiter.take('ip1', 1000), true)
  assert.equal(limiter.take('ip1', 1000), true)
  assert.equal(limiter.take('ip1', 1000), false, '超过 2 次/窗口应拒绝')
  assert.equal(limiter.take('ip2', 1000), true, '不同 IP 互不影响')
  assert.equal(limiter.take('ip1', 2500), true, '窗口滚过后恢复')

  const lock = new FailureLock(3, 60_000)
  assert.equal(lock.lockedFor('phone', 1000), 0)
  lock.fail('phone', 1000)
  lock.fail('phone', 1000)
  assert.equal(lock.lockedFor('phone', 1000), 0, '未到阈值不锁')
  lock.fail('phone', 1000)
  assert.ok(lock.lockedFor('phone', 1000) > 0, '第 3 次失败后锁定')
  lock.reset('phone')
  assert.equal(lock.lockedFor('phone', 1000), 0)
})
