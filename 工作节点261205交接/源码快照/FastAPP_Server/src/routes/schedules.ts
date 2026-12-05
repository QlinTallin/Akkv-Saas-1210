import { Router } from 'express'
import { h, ok, ApiError } from '../http'
import { getDayDetail, getMonthSchedule } from '../services/schedule'
import { isMonth } from '../lib/time'

export const schedulesRouter = Router()

/**
 * 摄影师只能看自己的：账号绑了 photographer 就强制用它，忽略前端传来的值。
 * 店长（role=admin）不受限，可以看所有人。
 */
function lockPhotographer(req: { user?: { role: string; photographer: string | null } }, asked: string): string {
  const u = req.user
  if (u && u.role === 'photographer') {
    if (!u.photographer) throw ApiError.forbidden('这个账号还没绑定摄影师，找店长设置', 'NO_PHOTOGRAPHER')
    return u.photographer
  }
  return asked || 'qinglin'
}

const PHOTOGRAPHERS = new Set(['qinglin', 'xiaqi'])

/**
 * GET /api/schedules?month=YYYY-MM&photographer=qinglin
 *
 * 公开接口：不登录也能看档期（否则客户连"能不能约"都看不到）。
 * 返回每天的状态与剩余可排时长；具体能选哪些开始时间要看商品，走 /day。
 */
schedulesRouter.get(
  '/',
  h(async (req, res) => {
    const month = String(req.query.month ?? '').trim()
    const photographer = lockPhotographer(req, String(req.query.photographer ?? '').trim())

    if (!isMonth(month)) throw ApiError.badRequest('month 需为 YYYY-MM', 'BAD_MONTH')
    if (!PHOTOGRAPHERS.has(photographer)) throw ApiError.badRequest('未知摄影师', 'BAD_PHOTOGRAPHER')

    const days = await getMonthSchedule(month, photographer)
    ok(res, days)
  }),
)

/**
 * GET /api/schedules/day?date=YYYY-MM-DD&photographer=qinglin&packageId=pkg-zp-single
 *
 * 单个日期下，某个商品还有哪些开始时间可选。
 * packageId 可选：不传就用营业参数的默认时长（120 分钟）。
 * 时段是现场按「时长 + 缓冲」推出来的，不是数据库里预插的模板。
 */
schedulesRouter.get(
  '/day',
  h(async (req, res) => {
    const date = String(req.query.date ?? '').trim()
    const photographer = lockPhotographer(req, String(req.query.photographer ?? '').trim())
    const packageId = String(req.query.packageId ?? '').trim() || undefined
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw ApiError.badRequest('date 需为 YYYY-MM-DD', 'BAD_DATE')
    if (!PHOTOGRAPHERS.has(photographer)) throw ApiError.badRequest('未知摄影师', 'BAD_PHOTOGRAPHER')

    ok(res, await getDayDetail(date, photographer, packageId))
  }),
)
