import { z } from 'zod'
import { query, tx } from '../db'
import { ApiError } from '../http'
import { newId } from './id'
import { assertStoredFileUrl } from './net'
import { viewUrlForOrderFile } from './fileViews'

/**
 * 「参考资料」通道（bug5）——用户原话：
 *   "客户上传图片，然后发送一些他想拍摄的东西，我上传我想拍的图片，并发送一些我想拍的东西，
 *    拍摄计划就是我们两个所有人的图，这个也会进入到 PS 去，作为后期修图的一个小依据。"
 *
 * 复用两张表，不新开表：
 *   order_files   kind='reference'  存双方的参考图
 *   order_messages stage='brief'   存双方的一句话想法（和早期沟通留言同一 stage）
 * by（customer / studio）一律由 created_by 的角色判定，不信前端传的值。
 */

/** 一次最多 20 张参考图（和 /api/upload 多图上限一致） */
export const REFERENCE_MAX_FILES = 20

const urlList = z.array(z.string().trim().min(1).max(1024)).max(REFERENCE_MAX_FILES)

/** 提交体：多图 + 可选文字。兼容 urls（桌面/小程序新契约）与 images（老命名）。 */
export const referenceBodySchema = z.object({
  urls: urlList.optional(),
  images: urlList.optional(),
  note: z.string().trim().max(2000).optional(),
})

export type ReferenceBody = z.infer<typeof referenceBodySchema>

/** 合并 urls/images 两种字段名并去重（同一张图别落两条 order_files） */
export function referenceUrlsOf(body: ReferenceBody): string[] {
  return [...new Set([...(body.urls ?? []), ...(body.images ?? [])])]
}

/** created_by 的角色 → 前端要的 by。admin/photographer 都是工作室侧。 */
export function byOfRole(role: string | null | undefined): 'customer' | 'studio' {
  return role === 'admin' || role === 'photographer' ? 'studio' : 'customer'
}

/**
 * 谁能往这单加参考资料：客户只能加自己的单；商家侧另由 assertOwnOrder 校验归属。
 * 游客（未绑手机号）一律不行 —— 路由上还有 requirePhoneBound 兜底。
 */
export function canAddReferences(orderUserId: string, user: { id: string; role: string }): boolean {
  if (user.role === 'admin' || user.role === 'photographer') return true
  if (user.role !== 'customer') return false
  return orderUserId === user.id
}

export interface ReferenceFileView {
  id: string
  url: string
  createdAt: string
  by: 'customer' | 'studio'
}

export interface ReferenceNoteView {
  id: string
  body: string
  createdAt: string
  by: 'customer' | 'studio'
}

export interface ReferenceBundle {
  files: ReferenceFileView[]
  notes: ReferenceNoteView[]
}

export interface ReferenceWriteResult {
  fileIds: string[]
  noteId: string | null
}

/**
 * 落库：参考图进 order_files（kind='reference'），文字进 order_messages（stage='brief'）。
 * URL 只接受本服务 / 对象存储公开前缀（和成品链接同一套校验），杜绝把内网地址存进订单。
 */
export async function addReferences(
  orderId: string,
  actor: { id: string; role: string },
  body: ReferenceBody,
): Promise<ReferenceWriteResult> {
  const urls = referenceUrlsOf(body)
  const note = (body.note ?? '').trim()
  if (!urls.length && !note) {
    throw ApiError.badRequest('至少上传一张参考图，或写一句想拍的内容', 'EMPTY_REFERENCE')
  }
  if (urls.length > REFERENCE_MAX_FILES) {
    throw ApiError.badRequest(`一次最多 ${REFERENCE_MAX_FILES} 张参考图`, 'TOO_MANY_FILES')
  }
  for (const url of urls) assertStoredFileUrl(url)

  const sender = byOfRole(actor.role)
  const fileIds: string[] = []
  let noteId: string | null = null
  await tx(async (conn) => {
    for (const url of urls) {
      const id = newId()
      await conn.query(
        'INSERT INTO order_files (id, order_id, kind, name, fs_name, url, size, created_by) VALUES (?,?,?,?,?,?,?,?)',
        [id, orderId, 'reference', '参考图', null, url, 0, actor.id],
      )
      fileIds.push(id)
    }
    if (note) {
      noteId = newId()
      await conn.query('INSERT INTO order_messages (id, order_id, stage, sender, body, created_by) VALUES (?,?,?,?,?,?)', [
        noteId,
        orderId,
        'brief',
        sender,
        note,
        actor.id,
      ])
    }
    await conn.query('INSERT INTO order_logs (id, order_id, action, actor_id, payload) VALUES (?,?,?,?,?)', [
      newId(),
      orderId,
      'reference_add',
      actor.id,
      JSON.stringify({ by: sender, files: fileIds.length, hasNote: Boolean(note) }),
    ])
  })
  return { fileIds, noteId }
}

/** 双方读同一份：参考图按时间正序，by 由 created_by 的角色推出；文字取 stage='brief' 的留言。 */
export async function listReferences(orderId: string): Promise<ReferenceBundle> {
  const files = await query<{ id: string; url: string; created_at: string; role: string | null }>(
    `SELECT f.id, f.url, f.created_at, u.role
       FROM order_files f LEFT JOIN users u ON u.id = f.created_by
      WHERE f.order_id = ? AND f.kind = 'reference'
      ORDER BY f.created_at ASC, f.id ASC`,
    [orderId],
  )
  const notes = await query<{ id: string; body: string; created_at: string; sender: string }>(
    `SELECT id, body, created_at, sender
       FROM order_messages
      WHERE order_id = ? AND stage = 'brief'
      ORDER BY created_at ASC, id ASC`,
    [orderId],
  )
  return {
    files: files.map((f) => ({
      id: f.id,
      // 参考图 = 客户/商家的原片，不直出原图：返回服务端水印地址
      url: viewUrlForOrderFile({ id: f.id, kind: 'reference', url: f.url }),
      createdAt: String(f.created_at),
      by: byOfRole(f.role),
    })),
    notes: notes.map((n) => ({
      id: n.id,
      body: n.body,
      createdAt: String(n.created_at),
      by: n.sender === 'studio' ? 'studio' : 'customer',
    })),
  }
}

/** 商家侧删除参考图/想法时用：只允许删 kind='reference' 的行，别误删成品。 */
export async function isReferenceFile(orderId: string, fileId: string): Promise<boolean> {
  const row = await query<{ id: string }>(
    "SELECT id FROM order_files WHERE id = ? AND order_id = ? AND kind = 'reference' LIMIT 1",
    [fileId, orderId],
  )
  return row.length > 0
}
