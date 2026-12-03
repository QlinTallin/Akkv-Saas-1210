import assert from 'node:assert/strict'
import test from 'node:test'
import { buildKey, extOf } from '../src/storage/keys'
import { keyFromUrl } from '../src/storage'
import { config } from '../src/config'

test('对象键：租户/用途/年月/随机名', () => {
  const key = buildKey('photos', 'webp', {
    tenant: 't-shop',
    date: new Date('2026-11-15T04:00:00Z'),
  })
  assert.match(key, /^t-shop\/photos\/2026\/11\/[0-9a-z]{26}\.webp$/)
})

test('对象键：租户名只留安全字符，空则回退默认租户', () => {
  const dirty = buildKey('retouch', 'jpg', { tenant: '../../etc/passwd' })
  assert.ok(!dirty.includes('..'), '不允许出现路径穿越')
  assert.ok(dirty.startsWith('etcpasswd/') || dirty.startsWith(`${config.storage.tenant}/`))
})

test('扩展名：mime 优先于文件名，未知形态兜底 bin', () => {
  assert.equal(extOf('a.PNG', 'image/png'), 'png')
  assert.equal(extOf('photo.heic', 'application/octet-stream'), 'heic')
  assert.equal(extOf('', ''), 'bin')
})

test('从公开地址反推对象键（删记录时顺手删文件要用）', () => {
  const base =
    config.storage.driver === 's3'
      ? config.storage.s3.publicBase
      : `${config.publicBase.replace(/\/+$/, '')}/uploads`
  const key = 't-default/photos/2026/11/abc.webp'
  assert.equal(keyFromUrl(`${base}/${key}`), key)
  // 带 OSS 图片处理参数或缓存参数也要能还原
  assert.equal(keyFromUrl(`${base}/${key}?x-oss-process=image/resize,w_480`), key)
  // 外部图床地址反推不出来，返回 null 让调用方跳过
  assert.equal(keyFromUrl('https://picsum.photos/seed/a/750/1000'), null)
})
