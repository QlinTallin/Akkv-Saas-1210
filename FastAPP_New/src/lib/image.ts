import Taro from '@tarojs/taro'

/**
 * http 图片 → 本地临时文件的小工具（仅小程序端用得上）。
 *
 * 背景：微信新基础库（3.18.x 起）**禁止 <Image> 组件加载 http 图片**，即使
 * 开发者工具勾了「不校验合法域名」也会被拦：
 *   errMsg: 图片链接 http://… 不再支持 HTTP，请升级 HTTPS
 * 内网调试期服务端只有 http，所以先用 `Taro.downloadFile`（走 request 网络层，
 * 勾了「不校验」可以放行）把图片下到本地临时文件，再让 Image 渲染 tempFilePath。
 *
 * 缓存策略：模块级 Map（key = 原始 http 地址），小程序临时文件在本次启动生命周期
 * 内一直有效，所以页面卸载也不清理；并发的重复下载用 pending Map 去重。
 */
const tempPathCache = new Map<string, string>()
const pendingDownloads = new Map<string, Promise<string>>()

export function isHttpUrl(url?: string | null): boolean {
  return /^http:\/\//i.test(String(url ?? '').trim())
}

export function getCachedImageTempPath(url: string): string {
  return tempPathCache.get(url) ?? ''
}

export function setCachedImageTempPath(url: string, tempFilePath: string): void {
  if (url && tempFilePath) tempPathCache.set(url, tempFilePath)
}

/**
 * http 图片下载为本地临时文件并返回 tempFilePath；同一地址并发调用只下载一次。
 * 下载失败会 reject，由调用方决定是否降级成直接给 <Image src="http">。
 */
export function loadHttpImageTempPath(url: string): Promise<string> {
  const cached = tempPathCache.get(url)
  if (cached) return Promise.resolve(cached)

  const running = pendingDownloads.get(url)
  if (running) return running

  const task = Taro.downloadFile({ url })
    .then((result) => {
      const statusCode = Number(result.statusCode ?? 0)
      const tempFilePath = result.tempFilePath ?? ''
      if (statusCode < 200 || statusCode >= 300 || !tempFilePath) {
        throw new Error(`downloadFile 失败：statusCode=${statusCode}`)
      }
      tempPathCache.set(url, tempFilePath)
      // 真机/单测共用的一条验收日志：resolved 是完整绝对地址，Image 真正渲染的是 tempFilePath
      console.info('[RemoteImage] http 图已转为本地临时文件，Image 使用 tempFilePath', {
        resolved: url,
        tempFilePath,
      })
      return tempFilePath
    })
    .finally(() => {
      pendingDownloads.delete(url)
    })

  pendingDownloads.set(url, task)
  return task
}
