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
  sort: number
}

function map(r: Row) {
  const parsed = typeof r.windows === 'string' ? JSON.parse(r.windows) : r.windows
  return { id: r.id, name: r.name, photographer: r.photographer, windows: parsed, sort: r.sort }
}

adminTemplatesRouter.get(
  '/',
  h(async (_req, res) => {
    const rows = await query<Row>('SELECT id, name, photographer, windows, sort FROM schedule_templates ORDER BY sort, name')
    ok(res, rows.map(map))
  }),
)

const BODY = z.object({
  name: z.string().trim().min(1).max(20),
  photographer: z.string().trim().max(24).nullable().optional(),
  windows: z
    .array(z.object({ start: z.string(), end: z.string(), capacity: z.number().int().min(0).max(20) }))
    .min(1)
    .max(12),
})

adminTemplatesRouter.post(
  '/',
  h(async (req, res) => {
    const body = BODY.parse(req.body)
    const id = newId()
    await exec('INSERT INTO schedule_templates (id, name, photographer, windows) VALUES (?, ?, ?, ?)', [
      id,
      body.name,
      body.photographer ?? null,
      JSON.stringify(body.windows),
    ])
    const row = await one<Row>('SELECT id, name, photographer, windows, sort FROM schedule_templates WHERE id = ?', [id])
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
