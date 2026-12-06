/**
 * 上传前在本机压缩图片。
 *
 * 用户要求（2026-12-06）：「我电脑的算力是够的……让我电脑给图片都压缩到 512KB」。
 * 契约：长边 ≤ 2560、JPEG 质量迭代到 ≤ 512KB；失败回退原图（宁可传大，不能传丢）。
 * 只压位图；PDF / zip / 其它文件原样返回，由 uploadFile 直接传。
 */

export const COMPRESS_MAX_EDGE = 2560
export const COMPRESS_MAX_BYTES = 512 * 1024

export type CompressResult = {
  /** 真正要上传的文件（压成功是新的 jpg File，否则就是原文件） */
  file: File
  originalBytes: number
  bytes: number
  compressed: boolean
  /** 压缩失败原因，仅用于排查，不展示给用户 */
  error?: string
}

/** 8.4MB / 480KB 这种人话单位 */
export function shortBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0KB'
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)}MB`
  if (n >= 1024) return `${Math.round(n / 1024)}KB`
  return `${Math.max(1, Math.round(n))}B`
}

/** 浏览器能解码的位图格式；其余（PDF、zip、HEIC 等）不动 */
function isBitmap(file: File): boolean {
  return /^image\/(jpeg|png|webp|bmp|gif)$/i.test(file.type)
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality)
  })
}

/** 压一张图；非图片、已足够小、解码失败都原样返回。 */
export async function compressImage(file: File): Promise<CompressResult> {
  const originalBytes = file.size
  const passthrough = (error?: string): CompressResult => ({ file, originalBytes, bytes: file.size, compressed: false, error })
  if (!isBitmap(file)) return passthrough()
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return passthrough('no-canvas')

  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return passthrough('decode-failed')
  }

  try {
    const longEdge = Math.max(bitmap.width, bitmap.height)
    let scale = Math.min(1, COMPRESS_MAX_EDGE / longEdge)
    // 已经够小：不重编码，避免白白掉画质
    if (scale === 1 && file.size <= COMPRESS_MAX_BYTES) return passthrough()

    let blob: Blob | null = null
    // 长边 ≤2560 起；质量压到 0.4 还超标，就把长边再缩 20% 重压（最多 4 轮），直到 ≤512KB。
    // 单靠降质量对噪声多的原片不够（会停在 1MB 以上），所以必须同时缩尺寸。
    for (let round = 0; round < 4; round += 1) {
      const w = Math.max(1, Math.round(bitmap.width * scale))
      const h = Math.max(1, Math.round(bitmap.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) return passthrough('no-ctx')
      // JPEG 没有透明通道：先铺白，避免 PNG 透明区变黑块
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, w, h)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bitmap, 0, 0, w, h)

      let quality = 0.9
      for (let i = 0; i < 9; i += 1) {
        blob = await toJpeg(canvas, quality)
        if (!blob) return passthrough('encode-failed')
        if (blob.size <= COMPRESS_MAX_BYTES) break
        if (quality <= 0.4) break
        quality = Math.max(0.4, quality - 0.07)
      }
      if (blob && blob.size <= COMPRESS_MAX_BYTES) break
      if (round === 3) break
      scale *= 0.8
    }
    if (!blob) return passthrough('encode-failed')
    // 压完反而更大（小尺寸 png 之类）：保留原图
    if (blob.size >= originalBytes) return passthrough()

    const name = file.name.replace(/\.[^.]+$/, '') + '.jpg'
    const out = new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() })
    return { file: out, originalBytes, bytes: out.size, compressed: true }
  } catch (e) {
    return passthrough(e instanceof Error ? e.message : 'compress-failed')
  } finally {
    bitmap.close?.()
  }
}

/** 压缩一批图，返回汇总文案用的体积对比（只统计真的压过的）。 */
export function compressSummary(results: CompressResult[]): { count: number; before: number; after: number } {
  let count = 0
  let before = 0
  let after = 0
  for (const r of results) {
    if (!r.compressed) continue
    count += 1
    before += r.originalBytes
    after += r.bytes
  }
  return { count, before, after }
}
