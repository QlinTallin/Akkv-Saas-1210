import { config } from '../config'
import { keyFromUrl } from '../storage'
import { DEFAULT_WATERMARK_WIDTH, signedFileUrlForKey, signedFileUrlForId } from './fileTokens'

/**
 * 业务图片对客户端暴露的地址（保持"接口兼容、前端不改"的关键一层）。
 *
 * 数据库里 order_files.url / orders.download_url 仍然存原始对象地址
 * （导出 ZIP、删除文件、LrC 插件比对都靠它，不能动）。但**返回给前端**时
 * 统一换成安全地址：
 *   - 预览/试修/参考图等图片 → /api/files/:id/watermarked（服务端水印，`<img>` 可直接用）
 *   - 成片/交付 ZIP 等需要原件的 → /api/files/signed/<token>（10 分钟能力 URL，`<a>` 可直接用）
 *   - 已经是我们新地址的（幂等）→ 原样返回，避免二次签名
 *
 * 这样小程序/桌面端不用改代码：它们只是拿到 URL 去 <img>/下载。
 */

const IMAGE_EXT = /\.(jpe?g|png|webp|gif)$/i
const IMAGE_KINDS = new Set(['raw', 'retouch', 'preview', 'reference', 'other', 'photos'])

function base(): string {
  return config.publicBase.replace(/\/+$/, '')
}

/** 订单文件是否按"图片预览"处理（PDF/zip 走签名下载） */
export function isImageFile(kind: string, url: string): boolean {
  if (IMAGE_KINDS.has(kind) && !/\.(pdf|zip)$/i.test(url)) return true
  return IMAGE_EXT.test(String(url ?? '').split('?')[0] ?? '')
}

/** 服务端水印预览地址（绝对地址，前端无需鉴权头即可加载） */
export function watermarkedFileUrl(fileId: string, width = DEFAULT_WATERMARK_WIDTH): string {
  return `${base()}/api/files/${encodeURIComponent(fileId)}/watermarked?w=${encodeURIComponent(String(width))}`
}

/** 原图鉴权地址（必须带 Authorization，用于插件/管理端/下载） */
export function originalFileApiUrl(fileId: string): string {
  return `${base()}/api/files/${encodeURIComponent(fileId)}`
}

/**
 * 订单文件行 → 给前端的 URL。
 * 非图片（pdf / zip / 未知二进制）给短时签名原图地址，`<a download>` 可直接点。
 * 签名时绑定来源 `row.id`（审计第 4 条）：删掉 order_files 记录后旧地址 404。
 */
export function viewUrlForOrderFile(row: { id: string; kind?: string | null; url?: string | null }): string {
  const raw = String(row.url ?? '')
  if (isImageFile(String(row.kind ?? ''), raw)) return watermarkedFileUrl(row.id)
  const key = keyFromUrl(raw)
  if (key) return signedFileUrlForKey(key, { mode: 'o', fileId: row.id }).url
  return raw
}

/**
 * 存储地址（数据库里存的旧 /uploads/… 绝对地址）→ 前端可安全展示的地址。
 * 用于 retouch_images 这类"没有 order_files.id"的老字段。
 */
export function viewUrlForStoredUrl(storedUrl: string): string {
  const raw = String(storedUrl ?? '').trim()
  if (!raw) return raw
  // 已经是我们签发的地址（老客户端提交回来）→ 原样返回
  if (raw.startsWith(`${base()}/api/files/`)) return raw
  const key = keyFromUrl(raw)
  if (!key) return raw
  return signedFileUrlForKey(key, { mode: 'w', width: DEFAULT_WATERMARK_WIDTH }).url
}

/** 交付下载（orders.download_url）→ 10 分钟签名原图地址；外部网盘链接原样返回 */
export function signedDownloadUrlForStoredUrl(storedUrl: string): string {
  const raw = String(storedUrl ?? '').trim()
  if (!raw) return raw
  if (raw.startsWith(`${base()}/api/files/`)) return raw
  const key = keyFromUrl(raw)
  if (!key) return raw
  return signedFileUrlForKey(key, { mode: 'o' }).url
}

/** 管理端/客户端主动换短时原图地址（等价于 POST /api/files/:id/signed 的服务端版本） */
export function signedOriginalUrlForFile(fileId: string): string {
  return signedFileUrlForId(fileId, { mode: 'o' }).url
}
