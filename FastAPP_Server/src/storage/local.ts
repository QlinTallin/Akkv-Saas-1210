import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import path from 'node:path'
import { config } from '../config'
import type { PutInput, StorageDriver, UrlOptions } from './types'

/**
 * 本地盘驱动：不买对象存储时用这个。
 *
 * 文件放在 `uploads/{key}`，由 `app.use('/uploads', express.static(...))` 直接提供。
 * 不支持直传，也不支持缩略图（width 会被忽略）——这两件事是本地盘的天然短板，
 * 所以切到 s3 之后收益最明显的就是这两项。
 */

export function localRoot(): string {
  const dir = config.upload.dir
  return path.isAbsolute(dir) ? dir : path.join(process.cwd(), dir)
}

function absOf(key: string): string {
  // key 里带 / 分段，先规范化再拼，避免 ../ 逃逸
  const safe = key
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join(path.sep)
  return path.join(localRoot(), safe)
}

export function createLocalDriver(): StorageDriver {
  return {
    name: 'local',

    async put({ key, body }: PutInput): Promise<void> {
      const abs = absOf(key)
      mkdirSync(path.dirname(abs), { recursive: true })
      if (Buffer.isBuffer(body)) {
        writeFileSync(abs, body)
      } else {
        // 大文件流式落盘：内存占用只是 64KB 块，不会把 30MB 原图整块读进堆
        await pipeline(body as Readable, createWriteStream(abs))
      }
    },

    async remove(key: string): Promise<void> {
      const abs = absOf(key)
      if (existsSync(abs)) rmSync(abs, { force: true })
    },

    async url(key: string, _opts?: UrlOptions): Promise<string> {
      return `${config.publicBase.replace(/\/+$/, '')}/uploads/${key}`
    },

    async presignPut(): Promise<string | null> {
      return null
    },

    async read(key: string): Promise<Buffer | null> {
      const abs = absOf(key)
      try {
        return readFileSync(abs)
      } catch {
        return null
      }
    },
  }
}
