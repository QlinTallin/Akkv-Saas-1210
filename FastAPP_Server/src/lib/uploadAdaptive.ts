import multer from 'multer'
import { closeSync, createReadStream, createWriteStream, mkdirSync, openSync, readSync, rmSync } from 'node:fs'
import { Readable } from 'node:stream'
import { config } from '../config'

/**
 * 上传的内存与并发阀门（防 OOM，服务 20 张 × 30MB 的场景）。
 *
 * 背景：以前统一走 multer.memoryStorage()，一次请求最多 20×30MB=600MB 全在
 * Node 堆里，NAS 那种 4G 内存的小机器并发两个请求就 OOM 重启。
 *
 * 这一层做三件事：
 *   1. 单文件超过 UPLOAD_STREAM_THRESHOLD_MB（默认 8MB）时，不整块进内存，
 *      边收边写临时文件，落盘时直接流式转存，内存占用只有 64KB 级别的块。
 *   2. 单次请求总大小超过 UPLOAD_MAX_TOTAL_MB（默认 60MB）→ 413 TOTAL_TOO_LARGE。
 *   3. 进程内信号量限制同时进入上传的请求数（默认 3），排队超过 30s → 503 TOO_BUSY。
 *
 * 这些导出 @internal 可是测试入口，tests/upload-limits.test.ts 直接打它们。
 */

/** 临时文件放在 uploads/tmp/，绝不对外暴露（/uploads 门禁只放 public/） */
export function uploadTmpDir(uploadsRoot: string): string {
  const tmp = `${uploadsRoot.replace(/[\\/]$/, '')}/tmp`
  mkdirSync(tmp, { recursive: true })
  return tmp
}

function busyError(): Error {
  // errorHandler 认 uploadCode/uploadStatus，翻译成 {message, code: 'TOO_BUSY'} 503
  return Object.assign(new Error('当前上传的人较多，请稍后再试'), {
    uploadCode: 'TOO_BUSY',
    uploadStatus: 503,
  })
}

function totalTooLargeError(actualMb: string, maxMb: number): Error {
  return Object.assign(new Error(`一次上传合计 ${actualMb}MB，超过单次上限 ${maxMb}MB，请分批上传`), {
    uploadCode: 'TOTAL_TOO_LARGE',
    uploadStatus: 413,
  })
}

export interface UploadSemaphore {
  acquire(): Promise<() => void>
  /** 测试/日志用 */
  readonly active: number
  readonly waiting: number
}

/**
 * 进程内信号量：超了排队，排队超过 timeoutMs 抛 TOO_BUSY。
 * 不引第三方依赖，几十行够用，也方便单测。
 */
export function createUploadSemaphore(maxConcurrent = config.upload.maxConcurrentWrites, timeoutMs = config.upload.queueTimeoutMs): UploadSemaphore {
  let active = 0
  let waiting = 0
  const queue: Array<() => void> = []

  const release = (): void => {
    active = Math.max(0, active - 1)
    const next = queue.shift()
    if (next) next()
  }

  const acquire = (): Promise<() => void> => {
    if (active < maxConcurrent) {
      active += 1
      return Promise.resolve(release)
    }
    waiting += 1
    return new Promise<() => void>((resolve, reject) => {
      let settled = false
      const grant = (): void => {
        if (settled) return
        settled = true
        waiting -= 1
        active += 1
        clearTimeout(timer)
        resolve(release)
      }
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        waiting -= 1
        const idx = queue.indexOf(grant)
        if (idx >= 0) queue.splice(idx, 1)
        reject(busyError())
      }, timeoutMs)
      queue.push(grant)
    })
  }

  return {
    acquire,
    get active() {
      return active
    },
    get waiting() {
      return waiting
    },
  }
}

/** 总大小校验：全部文件按字节累加，超了抛 413 TOTAL_TOO_LARGE */
export function checkUploadTotalSize(files: Array<{ size?: number }>, maxTotalMb = config.upload.totalMaxMb): void {
  const total = files.reduce((sum, f) => sum + Math.max(0, Number(f.size) || 0), 0)
  const max = maxTotalMb * 1024 * 1024
  if (total > max) {
    throw totalTooLargeError((total / 1024 / 1024).toFixed(1), maxTotalMb)
  }
}

/** 日志里那行 `[upload] files=3 total=42MB peakRss=…` 的格式化（单独导出便于断言） */
export function formatUploadLog(files: Array<{ size?: number }>, rssBytes = process.memoryUsage.rss()): string {
  const total = files.reduce((sum, f) => sum + Math.max(0, Number(f.size) || 0), 0)
  const totalMb = (total / 1024 / 1024).toFixed(1)
  const peakMb = (rssBytes / 1024 / 1024).toFixed(0)
  return `[upload] files=${files.length} total=${totalMb}MB peakRss=${peakMb}MB`
}

export interface AdaptiveStorageStats {
  /** 走临时文件（磁盘）的张数 */
  spooled: number
  /** 留在内存的张数 */
  buffered: number
}

export interface AdaptiveUploadStorage {
  engine: multer.StorageEngine
  stats: AdaptiveStorageStats
  tmpDir: string
}

export interface AdaptiveStorageOptions {
  uploadsRoot: string
  /** 字节；超过就走磁盘（默认 UPLOAD_STREAM_THRESHOLD_MB） */
  thresholdBytes?: number
  /** 单文件硬上限（默认 UPLOAD_MAX_MB） */
  maxFileBytes?: number
}

/** multer File 的两处差异：大文件没有 buffer（用 tempPath 代替），小文件才有 buffer */
export interface AdaptiveFile extends Omit<Express.Multer.File, 'buffer'> {
  /** 落盘后的临时文件路径（spooled 才有） */
  tempPath?: string
  /** spooled=false 时的内存块 */
  buffer?: Buffer
}

/**
 * 自适应 multer 存储：
 *   小文件保持旧行为（内存 Buffer，接着 sniffFileType 验文件头），
 *   大文件边收边写 tmp，最后只把路径交给路由去流式转存。
 *
 * 之所以不直接用 multer.diskStorage：diskStorage 对所有文件都落盘，
 * 5 张 200KB 的图也写盘太浪费；而 memoryStorage 又必然大文件进内存。
 * 这里按"已经收到多少字节"动态切换，两边好处都拿。
 */
export function createAdaptiveUploadStorage(opts: AdaptiveStorageOptions): AdaptiveUploadStorage {
  const threshold = opts.thresholdBytes ?? config.upload.streamThresholdMb * 1024 * 1024
  const maxFile = opts.maxFileBytes ?? config.upload.maxMb * 1024 * 1024
  const tmpDir = uploadTmpDir(opts.uploadsRoot)
  const stats: AdaptiveStorageStats = { spooled: 0, buffered: 0 }
  let seq = 0

  const engine: multer.StorageEngine = {
    _handleFile(_req, file, cb) {
      const chunks: Buffer[] = []
      let total = 0
      let out: ReturnType<typeof createWriteStream> | null = null
      let tempPath = ''
      let finished = false

      const fail = (err: unknown): void => {
        if (finished) return
        finished = true
        if (out) out.destroy()
        if (tempPath) rmSync(tempPath, { force: true })
        cb(err as Error)
      }

      const onData = (chunk: Buffer): void => {
        total += chunk.length
        if (total > maxFile) {
          fail(Object.assign(new Error('文件太大'), { name: 'MulterError', code: 'LIMIT_FILE_SIZE' }))
          return
        }
        if (out) {
          out.write(chunk)
          return
        }
        chunks.push(chunk)
        if (total > threshold) {
          seq += 1
          tempPath = `${tmpDir}/up-${Date.now()}-${seq}-${Math.random().toString(36).slice(2, 8)}.part`
          out = createWriteStream(tempPath)
          out.on('error', fail)
          for (const c of chunks) out.write(c)
          chunks.length = 0
        }
      }

      const onEnd = (): void => {
        if (finished) return
        finished = true
        const f = file as AdaptiveFile
        f.size = total
        if (out) {
          stats.spooled += 1
          f.tempPath = tempPath
          ;(f as unknown as { buffer?: Buffer }).buffer = undefined
          out.end(() => cb(null))
          return
        }
        stats.buffered += 1
        f.buffer = Buffer.concat(chunks)
        cb(null)
      }

      file.stream.on('data', onData)
      file.stream.on('end', onEnd)
      file.stream.on('error', fail)
    },

    _removeFile(_req, file, cb) {
      const f = file as AdaptiveFile
      if (f.tempPath) rmSync(f.tempPath, { force: true })
      cb(null)
    },
  }

  return { engine, stats, tmpDir }
}

/** 读文件头做真实类型判定（大文件不必整块读内存，读 64 字节足够） */
export function readFileHead(file: { buffer?: Buffer; tempPath?: string }, bytes = 64): Buffer {
  if (file.buffer) return file.buffer.subarray(0, bytes)
  if (file.tempPath) {
    const fd = openSync(file.tempPath, 'r')
    try {
      const buf = Buffer.alloc(bytes)
      const n = readSync(fd, buf, 0, bytes, 0)
      return buf.subarray(0, n)
    } finally {
      closeSync(fd)
    }
  }
  return Buffer.alloc(0)
}

/** 落盘时的 body：小文件给 Buffer，大文件给流（storage 驱动同时支持两种） */
export function fileBodyForStorage(file: { buffer?: Buffer; tempPath?: string }): Buffer | Readable {
  if (file.buffer) return file.buffer
  if (!file.tempPath) throw Object.assign(new Error('上传文件为空'), { uploadCode: 'BAD_UPLOAD', uploadStatus: 400 })
  return createReadStream(file.tempPath)
}

/** 清理一次请求留下的所有临时文件（失败/中断路径也要调） */
export function cleanupUploadFiles(files: Array<Express.Multer.File> | undefined): void {
  for (const f of files ?? []) {
    const tmp = (f as AdaptiveFile).tempPath
    if (tmp) rmSync(tmp, { force: true })
  }
}
