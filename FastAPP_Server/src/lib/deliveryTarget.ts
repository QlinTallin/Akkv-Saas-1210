import { z } from 'zod'
import { ApiError } from '../http'
import { parseHttpUrl } from './net'

/**
 * 完单时的取件方式（二选一）：
 *   - `finalFileIds`：用已上传的终稿做取件包（服务端打包，客户端拿一个 zip 链接）
 *   - `downloadUrl`：商家自己的外部网盘链接
 *
 * 背景（真机 2026-12-06）：以前 `file kind='final'` 上传就顺手把文件 URL 写成
 * `orders.download_url`，完单时商家根本没机会选，于是"取件链接不知道从哪生成的"。
 * 现在完单必须显式选一种，服务端也校验；两样都不给就不许完单。
 */
export const FINALIZE_BODY = z.object({
  downloadUrl: z.string().trim().max(512).optional(),
  finalFileIds: z.array(z.string().trim().min(1).max(40)).max(200).optional(),
})

export type DeliveryChoice =
  | { kind: 'external'; url: string }
  | { kind: 'files'; ids: string[] }

/** 解析完单请求体，得到二选一的取件方式；不合法直接抛 400。 */
export function deliveryChoiceOf(input: unknown): DeliveryChoice {
  const b = FINALIZE_BODY.parse(input ?? {})
  const url = (b.downloadUrl ?? '').trim()
  const ids = [...new Set((b.finalFileIds ?? []).map((s) => s.trim()).filter(Boolean))]
  if (url && ids.length > 0) {
    throw ApiError.badRequest(
      '取件方式只能二选一：用已上传的终稿打包，或填外部网盘链接',
      'AMBIGUOUS_DELIVERY_TARGET',
    )
  }
  if (url) {
    if (!parseHttpUrl(url)) {
      throw ApiError.badRequest('取件链接必须是 http(s) 地址，检查有没有空格或写成了网盘口令', 'BAD_DELIVERY_URL')
    }
    return { kind: 'external', url }
  }
  if (ids.length > 0) return { kind: 'files', ids }
  throw ApiError.badRequest(
    '完单前先选交付方式：用已上传的终稿做取件包，或填外部网盘链接',
    'NO_DELIVERY_TARGET',
  )
}
