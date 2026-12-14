import { existsSync, readdirSync, unlinkSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

/**
 * 水印预览磁盘缓存（审计第 4 条）。
 *
 * `/api/files/:fileId/watermarked` 会把生成好的水印图写到
 * `<uploads>/cache/<fileId>-<width>.jpg`；删除 order_files 记录后，如果只删库不清
 * 缓存，旧 URL 会一直命中磁盘缓存继续出图 —— 等于"删除"没生效。所以：
 *   1. 读缓存之前必须先确认 order_files 记录还在（在 routes/files.ts 做）；
 *   2. 删除文件记录成功后，清掉这个 fileId 的所有缓存（本文件 clearWatermarkCache）。
 */

/** uploads 根目录配置可能是相对路径（相对启动目录），统一转绝对路径 */
export function resolveUploadsRoot(dir: string): string {
  return isAbsolute(dir) ? dir : join(process.cwd(), dir)
}

/** 默认水印缓存目录：`<uploads>/<cacheSubdir>`，与 routes/files.ts 的默认值一致 */
export function defaultWatermarkCacheDir(uploadsDir: string, cacheSubdir: string): string {
  return join(resolveUploadsRoot(uploadsDir), cacheSubdir)
}

/** 某个 fileId 在指定宽度下的缓存路径 */
export function watermarkCachePath(cacheDir: string, fileId: string, width: number): string {
  return join(cacheDir, `${fileId}-${width}.jpg`)
}

/**
 * 清掉一个 fileId 的全部水印缓存（所有宽度），返回删除的文件数。
 *
 * 缓存是纯派生数据，删失败（目录不存在/文件被占用）不能影响删除文件记录本身，
 * 所以这里吞掉 IO 错误；目录不存在时返回 0。
 */
export function clearWatermarkCache(cacheDir: string, fileId: string): number {
  if (!fileId) return 0
  const prefix = `${fileId}-`
  let names: string[]
  try {
    names = readdirSync(cacheDir)
  } catch {
    return 0
  }
  let removed = 0
  for (const name of names) {
    if (!name.startsWith(prefix) || !name.endsWith('.jpg')) continue
    try {
      unlinkSync(join(cacheDir, name))
      removed += 1
    } catch {
      /* 纯缓存，删不掉就留着，下次读缓存时仍会先查库 */
    }
  }
  return removed
}

/** 供测试/诊断：该 fileId 是否还有缓存文件（glob `<fileId>-*.jpg` 的非空判定） */
export function hasWatermarkCache(cacheDir: string, fileId: string): boolean {
  if (!existsSync(cacheDir)) return false
  try {
    return readdirSync(cacheDir).some((name) => name.startsWith(`${fileId}-`) && name.endsWith('.jpg'))
  } catch {
    return false
  }
}
