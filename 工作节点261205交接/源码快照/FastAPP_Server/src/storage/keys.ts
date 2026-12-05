import { config } from '../config'
import { newId } from '../lib/id'
import type { StorageKind } from './types'

/**
 * 对象键（= 对象存储里的路径）布局：
 *
 *   {tenant}/{kind}/{yyyy}/{mm}/{id}.{ext}
 *   例：t-default/photos/2026/11/00k3f9a1b2c3d4e5.webp
 *
 * 为什么要带 tenant 和年月：
 * - 多租户：以后按 `t-xxx/` 前缀统计用量、整租户导出或删除，都是一条前缀操作；
 * - 年月：文件多了之后按前缀列目录不会一次列几十万条，OSS 控制台也能按目录浏览。
 */

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

/** 从 mime 或原文件名取扩展名，统一小写、只留字母数字 */
export function extOf(originalName: string | undefined, contentType: string | undefined): string {
  const byMime = contentType ? EXT_BY_MIME[contentType.toLowerCase()] : undefined
  if (byMime) return byMime
  const raw = (originalName ?? '').split('.').pop() ?? ''
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5)
  return cleaned || 'bin'
}

export function tenantOf(explicit?: string): string {
  const t = (explicit ?? '').trim() || config.storage.tenant
  return t.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 't-default'
}

export function buildKey(
  kind: StorageKind,
  ext: string,
  opts: { tenant?: string; date?: Date } = {},
): string {
  const d = opts.date ?? new Date()
  const yyyy = String(d.getFullYear())
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  return `${tenantOf(opts.tenant)}/${kind}/${yyyy}/${mm}/${newId()}.${ext}`
}
