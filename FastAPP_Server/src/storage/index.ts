import { config } from '../config'
import { createLocalDriver } from './local'
import { createS3Driver } from './s3'
import type { StorageDriver } from './types'

/**
 * 全局唯一的存储入口。
 *
 * 切换驱动只改 `.env` 的 `STORAGE_DRIVER`：
 *   STORAGE_DRIVER=local  → 存 `uploads/`（不花钱，但不支持直传与缩略图）
 *   STORAGE_DRIVER=s3     → 存对象存储（支持直传与 `?x-oss-process` 缩略图）
 *
 * 业务代码永远写 `storage.put(...)` / `storage.url(...)`，不写 OSS SDK。
 */

let instance: StorageDriver | null = null

export function storage(): StorageDriver {
  if (instance) return instance
  instance = config.storage.driver === 's3' ? createS3Driver() : createLocalDriver()
  return instance
}

export function storageInfo(): { driver: string; bucket?: string; publicBase: string } {
  const s = config.storage
  return {
    driver: s.driver,
    ...(s.driver === 's3' ? { bucket: s.s3.bucket } : {}),
    publicBase: s.driver === 's3' ? s.s3.publicBase : config.publicBase,
  }
}

/**
 * 从公开 URL 反推对象键，用于"删记录时顺手删文件"。
 * 反推不出来（比如外部图床地址）就返回 null，调用方跳过删除即可。
 */
export function keyFromUrl(url: string): string | null {
  if (!url) return null
  const clean = url.split('?')[0] ?? ''
  const bases =
    config.storage.driver === 's3'
      ? [config.storage.s3.publicBase.replace(/\/+$/, '')]
      : [`${config.publicBase.replace(/\/+$/, '')}/uploads`]
  for (const base of bases) {
    if (base && clean.startsWith(`${base}/`)) return clean.slice(base.length + 1)
  }
  return null
}

export { buildKey, extOf, tenantOf } from './keys'
export type { StorageDriver, StorageKind, UrlOptions } from './types'
