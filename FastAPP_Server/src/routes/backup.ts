/**
 * 导入导出：把"这家店的全部业务数据"打成一个 JSON。
 * 照片本体不进 JSON（太大），只带 URL —— 原图本来就在摄影电脑上。
 */
import { Router } from 'express'
import { requireAdmin, requireAuth, requireMerchant } from '../auth'
import { exec, query } from '../db'
import { h, ok } from '../http'

export const backupRouter = Router()
backupRouter.use(requireAuth, requireMerchant, requireAdmin)

const TABLES = [
  'packages', 'photos', 'comic_cons', 'equipment', 'partners', 'notices', 'texts', 'settings',
  'schedule_days', 'schedule_windows', 'schedule_templates', 'coupons', 'coupon_codes',
  'orders', 'order_files', 'order_messages', 'order_plans', 'plan_equipment', 'order_selections',
] as const

backupRouter.get(
  '/export',
  h(async (_req, res) => {
    const data: Record<string, unknown> = { version: 1, exportedAt: new Date().toISOString() }
    for (const t of TABLES) data[t] = await query(`SELECT * FROM ${t}`)
    res.setHeader('Content-Disposition', 'attachment; filename="fastapp-backup.json"')
    res.json(data)
  }),
)

backupRouter.post(
  '/import',
  h(async (req, res) => {
    const body = req.body as Record<string, unknown>
    const counts: Record<string, number> = {}
    for (const t of TABLES) {
      const rows = body[t]
      if (!Array.isArray(rows) || rows.length === 0) continue
      const cols = Object.keys(rows[0] as Record<string, unknown>).filter((c) => /^[a-z_]+$/.test(c))
      const sql = `INSERT INTO ${t} (${cols.map((c) => `\`${c}\``).join(',')}) VALUES (${cols.map(() => '?').join(',')})`
      const update = cols.filter((c) => c !== 'id').map((c) => `\`${c}\` = VALUES(\`${c}\`)`).join(',')
      const final = update ? `${sql} ON DUPLICATE KEY UPDATE ${update}` : sql
      for (const row of rows as Array<Record<string, unknown>>) {
        await exec(final, cols.map((c) => (row[c] ?? null) as never))
      }
      counts[t] = rows.length
    }
    ok(res, { counts })
  }),
)
