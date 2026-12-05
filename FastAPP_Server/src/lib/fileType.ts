/**
 * 上传文件类型识别：看文件头（魔数），不信客户端给的 mimetype / 扩展名。
 *
 * 只认业务真正需要的 6 种：jpg / png / webp / gif / pdf / zip。
 * multer 的 fileFilter 只看 mimetype，随便改个 Content-Type 就能绕过，
 * 所以必须在这里再验一次内容。
 */

export type AllowedFileType = 'jpg' | 'png' | 'webp' | 'gif' | 'pdf' | 'zip'

const MIME_BY_TYPE: Record<AllowedFileType, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
  zip: 'application/zip',
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export function sniffFileType(input: Buffer | Uint8Array): AllowedFileType | null {
  const b = Buffer.isBuffer(input) ? input : Buffer.from(input)

  // JPEG: FF D8 FF
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (b.length >= 8 && b.subarray(0, 8).equals(PNG_SIG)) return 'png'

  // WebP: "RIFF" .... "WEBP"
  if (
    b.length >= 12 &&
    b.subarray(0, 4).toString('ascii') === 'RIFF' &&
    b.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp'
  }

  // GIF: "GIF87a" / "GIF89a"
  if (b.length >= 6) {
    const head = b.subarray(0, 6).toString('ascii')
    if (head === 'GIF87a' || head === 'GIF89a') return 'gif'
  }

  // PDF: "%PDF-"
  if (b.length >= 5 && b.subarray(0, 5).toString('ascii') === '%PDF-') return 'pdf'

  // ZIP: PK 03 04（普通）/ PK 05 06（空包）/ PK 07 08（分卷）
  if (
    b.length >= 4 &&
    b[0] === 0x50 &&
    b[1] === 0x4b &&
    ((b[2] === 0x03 && b[3] === 0x04) || (b[2] === 0x05 && b[3] === 0x06) || (b[2] === 0x07 && b[3] === 0x08))
  ) {
    return 'zip'
  }

  return null
}

/** 对象键扩展名用识别结果，不用原文件名（防止 a.jpg.php 这类花活） */
export function extForFileType(t: AllowedFileType): string {
  return t
}

/** 落盘/回源的 Content-Type 用识别结果，不用客户端声明 */
export function mimeForFileType(t: AllowedFileType): string {
  return MIME_BY_TYPE[t]
}
