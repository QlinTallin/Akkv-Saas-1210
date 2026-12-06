/**
 * 小程序端 http 图片 → downloadFile 临时文件 的桥接单测（零依赖）。
 *
 * 用 Node 的 module.registerHooks 把 `@tarojs/taro` 换成假实现，直接跑
 * `src/lib/image.ts` 的真实代码，验证：并发同 URL 只下载一次、成功后走缓存。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerHooks } from 'node:module'

const downloads = []

globalThis.__taroDownloadFile = (options) => {
  downloads.push(options.url)
  const index = downloads.length
  return Promise.resolve({
    statusCode: 200,
    tempFilePath: `wxfile://tmp_remote_image_${index}.jpg`,
  })
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@tarojs/taro') {
      const source = 'export default { downloadFile: (options) => globalThis.__taroDownloadFile(options) }'
      return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})

const { isHttpUrl, loadHttpImageTempPath, getCachedImageTempPath } = await import('../src/lib/image.ts')

test('isHttpUrl 只认 http://（https 不需要下载）', () => {
  assert.equal(isHttpUrl('http://192.168.100.249:3000/uploads/x.jpg'), true)
  assert.equal(isHttpUrl('https://cdn.example.com/x.jpg'), false)
  assert.equal(isHttpUrl('wxfile://tmp.jpg'), false)
  assert.equal(isHttpUrl(''), false)
})

test('同一 http 地址并发只下载一次，并缓存 tempFilePath', async () => {
  const url = 'http://192.168.100.249:3000/uploads/t-default/delivery/2026/12/mxbqlyhlahqm29us0odz7hnr.jpg'
  downloads.length = 0
  const [first, second] = await Promise.all([loadHttpImageTempPath(url), loadHttpImageTempPath(url)])
  assert.equal(first, second)
  assert.equal(downloads.length, 1, '并发两次只应触发一次 downloadFile')

  const cached = getCachedImageTempPath(url)
  assert.equal(cached, first)

  const third = await loadHttpImageTempPath(url)
  assert.equal(third, first)
  assert.equal(downloads.length, 1, '命中缓存后不再下载')
})
