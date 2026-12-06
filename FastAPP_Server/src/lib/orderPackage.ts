import { ApiError } from '../http'
import { fetchExportBuffer } from './net'
import { buildZip } from './zip'
import { keyFromUrl, storage } from '../storage'

/** 取件包里的一个终稿（只需要名字和可读地址）。 */
export interface PackableFile {
  name: string
  url: string
}

/** 这些错误码说明 URL 有安全问题，不能静默跳过，必须让整个打包失败。 */
const BLOCKED_CODES = new Set([
  'EXPORT_BLOCKED',
  'BAD_EXPORT_URL',
  'EXPORT_DNS_FAILED',
  'EXPORT_BAD_REDIRECT',
  'EXPORT_TOO_LARGE',
])

function safeName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\r\n]+/g, '_').trim()
  return cleaned.slice(0, 120) || '终稿'
}

/** 读回一个终稿的字节：本地盘直读优先，对象存储/外链走带 SSRF 防护的 fetch。 */
async function readFileBytes(url: string): Promise<Buffer | null> {
  const key = keyFromUrl(url)
  if (key) {
    try {
      const buf = (await storage().read?.(key)) ?? null
      if (buf) return buf
    } catch {
      // 读盘失败就落到 fetch 兜底
    }
  }
  try {
    return await fetchExportBuffer(url)
  } catch (e) {
    const err = e as ApiError
    if (BLOCKED_CODES.has(err.code)) throw e
    return null // 404/超时：跳过这个文件，别让整单完不了
  }
}

/**
 * 客户取件包：只装终稿 + 一份交付说明，打成一个 zip。
 *
 * 由 `POST /orders/:id/finalize` 调用，返回的 zip 由路由落盘换公开地址。
 * 选中的终稿一个都读不到时抛错（这时让商家改填网盘链接比给个空包强）。
 */
export async function buildDeliveryZip(
  orderNo: string,
  files: PackableFile[],
  noteLines: string[] = [],
): Promise<{ zip: Buffer; count: number; skipped: string[] }> {
  const entries: { name: string; data: Buffer }[] = []
  const used = new Set<string>()
  const skipped: string[] = []

  for (const f of files) {
    const data = await readFileBytes(f.url)
    if (!data) {
      skipped.push(f.name)
      continue
    }
    const base = safeName(f.name)
    const dot = base.lastIndexOf('.')
    const stem = dot > 0 ? base.slice(0, dot) : base
    const ext = dot > 0 ? base.slice(dot) : ''
    let name = `03-终稿/${base}`
    for (let i = 2; used.has(name); i++) name = `03-终稿/${stem}-${i}${ext}`
    used.add(name)
    entries.push({ name, data })
  }

  if (entries.length === 0) {
    throw ApiError.badRequest(
      '选中的终稿都读取失败了，没法打包成取件包；换一个文件，或直接填网盘链接',
      'DELIVERY_PACK_FAILED',
    )
  }

  const note = [`订单号：${orderNo}`, ...noteLines, '', `本包含 ${entries.length} 个终稿文件。`].join('\r\n')
  entries.push({ name: '交付说明.txt', data: Buffer.from('\ufeff' + note, 'utf8') })
  return { zip: buildZip(entries), count: entries.length - 1, skipped }
}
