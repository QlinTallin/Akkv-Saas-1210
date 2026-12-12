import sharp from 'sharp'

/**
 * 服务端水印：原图永远不出门，预览图在服务器上叠字。
 *
 * 小程序/桌面端原来只是"在图片上放一层浮层"，把 <img src> 直接指向原图
 * 就等于没有水印 —— 右键/抓包/改 CSS 全都能拿到原图。这里把水印烤进 JPEG：
 * 客户端拿到的像素本身就是带水印的，没法通过前端手段去掉。
 *
 * 视觉：两行斜向、重复平铺、opacity 0.18、-30°；
 * 两行错开半个 tile，密到"裁一小块还能看到字"，又不至于糊住照片。
 */

export const WATERMARK_TEXT = '两小只摄影 · 待选'
export const WATERMARK_OPACITY = 0.18
export const WATERMARK_ANGLE = -30

/** 平铺单元尺寸：太小会碎，太大会留大片空白 */
const TILE_W = 380
const TILE_H = 220
const FONT_SIZE = 28

const FONT_STACK = [
  'Microsoft YaHei',
  'PingFang SC',
  'Noto Sans CJK SC',
  'Source Han Sans SC',
  'WenQuanYi Zen Hei',
  'sans-serif',
].join(', ')

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * 生成覆盖整张图的 SVG（pattern 平铺 + 两行文字）。
 * 导出是为了单测能直接断言"两行 / 斜向 / 透明度"这些参数，不用真的解 JPEG。
 */
export function watermarkSvg(width: number, height: number, text = WATERMARK_TEXT): string {
  const t = escapeXml(text)
  const attrs = `font-family="${FONT_STACK}" font-size="${FONT_SIZE}" fill="#ffffff" fill-opacity="${WATERMARK_OPACITY}"`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.max(1, Math.round(width))}" height="${Math.max(1, Math.round(height))}">
  <defs>
    <pattern id="wm" width="${TILE_W}" height="${TILE_H}" patternUnits="userSpaceOnUse" patternTransform="rotate(${WATERMARK_ANGLE})">
      <text x="10" y="90" ${attrs}>${t}</text>
      <text x="-110" y="180" ${attrs}>${t}</text>
    </pattern>
  </defs>
  <rect width="100%" height="100%" fill="url(#wm)"/>
</svg>`
}

export interface WatermarkOptions {
  /** 目标宽度（像素）；原图更窄时不放大 */
  width: number
  /** JPEG 质量，默认 80（预览够看，体积小） */
  quality?: number
  text?: string
}

/**
 * 把原图缩放 + 叠水印，输出 JPEG buffer。
 * HEIC 之类 sharp 不认识的输入会抛错，调用方转 422/404，不要掉 500。
 */
export async function watermarkImage(input: Buffer, opts: WatermarkOptions): Promise<Buffer> {
  const source = sharp(input, { failOn: 'none' }).rotate() // 按 EXIF 转正，否则竖拍照片水印会歪
  const meta = await source.metadata()
  const sourceWidth = meta.width ?? opts.width
  const targetWidth = Math.max(1, Math.min(Math.round(opts.width), sourceWidth))

  // 先缩放到目标宽度，再在缩放后的画布上铺水印：水印文字大小相对稳定，
  // 不会因为原图 6000px 导致字小到看不见。
  const resized = await source.resize({ width: targetWidth, withoutEnlargement: true }).jpeg({ quality: opts.quality ?? 80 }).toBuffer()
  const outMeta = await sharp(resized).metadata()
  const overlay = Buffer.from(watermarkSvg(outMeta.width ?? targetWidth, outMeta.height ?? 1, opts.text))

  return sharp(resized)
    .composite([{ input: overlay, gravity: 'northwest' }])
    .jpeg({ quality: opts.quality ?? 80 })
    .toBuffer()
}

/** 是否为 sharp 能安全处理的栅格图（PDF/zip 不能走水印，直接给原文件） */
export function isRasterImage(contentType: string | null | undefined, filename = ''): boolean {
  const mime = (contentType ?? '').toLowerCase()
  if (mime.startsWith('image/')) return true
  return /\.(jpe?g|png|webp|gif)$/i.test(filename)
}
