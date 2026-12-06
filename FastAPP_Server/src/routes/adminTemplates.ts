/** 排期模板：把"常用三段"变成可命名的模板，一次排一周就点一下 */
import { Router } from 'express'
import { z } from 'zod'
import { requireMerchant, requireAuth } from '../auth'
import { exec, one, query } from '../db'
import { ApiError, h, ok } from '../http'
import { newId } from '../lib/id'

export const adminTemplatesRouter = Router()
adminTemplatesRouter.use(requireAuth, requireMerchant)

interface Row {
  id: string
  name: string
  photographer: string | null
  windows: unknown
  /** 2026-12-06：模板带地点（如"国家会展中心"），套用时一起写进当天 schedule_days.location */
  location: string | null
  sort: number
}

function map(r: Row) {
  const parsed = typeof r.windows === 'string' ? JSON.parse(r.windows) : r.windows
  return {
    id: r.id,
    name: r.name,
    photographer: r.photographer,
    windows: parsed,
    location: r.location ?? null,
    sort: r.sort,
  }
}

const SELECT = 'SELECT id, name, photographer, windows, location, sort FROM schedule_templates'

adminTemplatesRouter.get(
  '/',
  h(async (_req, res) => {
    const rows = await query<Row>(`${SELECT} ORDER BY sort, name`)
    ok(res, rows.map(map))
  }),
)

/** 模板地点（VARCHAR(120)，需求指定；展示/套用时再落到 schedule_days.location） */
const WINDOWS = z
  .array(z.object({ start: z.string(), end: z.string(), capacity: z.number().int().min(0).max(20) }))
  .min(1)
  .max(12)

const BODY = z.object({
  name: z.string().trim().min(1).max(20),
  photographer: z.string().trim().max(24).nullable().optional(),
  location: z.string().trim().max(120).nullable().optional(),
  windows: WINDOWS,
})

const PATCH_BODY = z.object({
  name: z.string().trim().min(1).max(20).optional(),
  photographer: z.string().trim().max(24).nullable().optional(),
  location: z.string().trim().max(120).nullable().optional(),
  windows: WINDOWS.optional(),
})

adminTemplatesRouter.post(
  '/',
  h(async (req, res) => {
    const body = BODY.parse(req.body)
    const id = newId()
    await exec('INSERT INTO schedule_templates (id, name, photographer, windows, location) VALUES (?, ?, ?, ?, ?)', [
      id,
      body.name,
      body.photographer ?? null,
      JSON.stringify(body.windows),
      body.location || null,
    ])
    const row = await one<Row>(`${SELECT} WHERE id = ?`, [id])
    ok(res, map(row!))
  }),
)

/** 编辑模板（改名字/地点/时段）——「场照模板要能改地点」在安卓端编辑弹层里直接走这里 */
adminTemplatesRouter.patch(
  '/:id',
  h(async (req, res) => {
    const body = PATCH_BODY.parse(req.body)
    const id = String(req.params.id ?? '')
    const existing = await one<Row>(`${SELECT} WHERE id = ?`, [id])
    if (!existing) throw ApiError.notFound('模板不存在', 'TEMPLATE_NOT_FOUND')

    const sets: string[] = []
    const params: unknown[] = []
    if (body.name !== undefined) {
      sets.push('name = ?')
      params.push(body.name)
    }
    if (body.photographer !== undefined) {
      sets.push('photographer = ?')
      params.push(body.photographer)
    }
    if (body.location !== undefined) {
      sets.push('location = ?')
      params.push(body.location || null)
    }
    if (body.windows !== undefined) {
      sets.push('windows = ?')
      params.push(JSON.stringify(body.windows))
    }
    if (!sets.length) return ok(res, map(existing))
    params.push(id)
    await exec(`UPDATE schedule_templates SET ${sets.join(', ')} WHERE id = ?`, params)
    const row = await one<Row>(`${SELECT} WHERE id = ?`, [id])
    ok(res, map(row!))
  }),
)

adminTemplatesRouter.delete(
  '/:id',
  h(async (req, res) => {
    await exec('DELETE FROM schedule_templates WHERE id = ?', [req.params.id])
    ok(res, { ok: true })
  }),
)
