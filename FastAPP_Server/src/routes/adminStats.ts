import { Router } from 'express'
import { z } from 'zod'
import { requireAuth, requireMerchant } from '../auth'
import { query } from '../db'
import { h, ok } from '../http'
import { requirePermission } from '../lib/permGuard'
import { addDays, todayStr } from '../lib/time'

export const adminStatsRouter = Router()

adminStatsRouter.use(requireAuth, requireMerchant)

/**
 * GET /api/admin/stats?from=&to=
 *
 * 先用订单表能算出来的真数据（单量、实收、客单价、按天/按人/按套系/按状态）。
 * 访问量、漏斗这类需要埋点的指标等前端埋点上线后再补 —— 宁可先空着，
 * 也不要摆一个"看起来有数"的假图。
 *
 * 权限：营业数据 = 钱，必须 finance:read（以前只要求"是商家"，摄影师也能看全店营收）。
 */
adminStatsRouter.get(
  '/',
  requirePermission('finance:read'),
  h(async (req, res) => {
    const q = z
      .object({
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      })
      .parse(req.query)

    const to = q.to ?? todayStr()
    const from = q.from ?? addDays(to, -29)

    const base = 'WHERE scheduled_date BETWEEN ? AND ?'
    const params = [from, to]

    const [totals, byDay, byPhotographer, byPackage, byStatus] = await Promise.all([
      query<{
        orders: number
        cancelled: number
        delivered: number
        booked_amount: number
        paid_amount: number
        deposit_amount: number
      }>(
        `SELECT COUNT(*) AS orders,
                SUM(status = 'cancelled') AS cancelled,
                SUM(status = 'delivered') AS delivered,
                SUM(CASE WHEN status <> 'cancelled' THEN total_amount ELSE 0 END) AS booked_amount,
                SUM(CASE WHEN status <> 'cancelled' THEN paid_amount ELSE 0 END) AS paid_amount,
                SUM(CASE WHEN status <> 'cancelled' THEN deposit_amount ELSE 0 END) AS deposit_amount
           FROM orders ${base}`,
        params,
      ),
      query<{ date: string; orders: number; paid: number }>(
        `SELECT scheduled_date AS date,
                COUNT(*) AS orders,
                SUM(CASE WHEN status <> 'cancelled' THEN paid_amount ELSE 0 END) AS paid
           FROM orders ${base}
          GROUP BY scheduled_date ORDER BY scheduled_date`,
        params,
      ),
      query<{ photographer: string; orders: number; paid: number; guests: number }>(
        `SELECT photographer,
                COUNT(*) AS orders,
                SUM(CASE WHEN status <> 'cancelled' THEN paid_amount ELSE 0 END) AS paid,
                SUM(CASE WHEN status <> 'cancelled' THEN guest_count ELSE 0 END) AS guests
           FROM orders ${base}
          GROUP BY photographer ORDER BY paid DESC`,
        params,
      ),
      query<{ package_name: string; orders: number; paid: number }>(
        `SELECT package_name,
                COUNT(*) AS orders,
                SUM(CASE WHEN status <> 'cancelled' THEN paid_amount ELSE 0 END) AS paid
           FROM orders ${base}
          GROUP BY package_name ORDER BY orders DESC`,
        params,
      ),
      query<{ status: string; n: number }>(`SELECT status, COUNT(*) AS n FROM orders ${base} GROUP BY status`, params),
    ])

    // 交期准时率：近 90 天「已交付」单里，实际交付日 <= 承诺交付日的占比。
    // 只统计有 deliver_deadline 的单（老数据/自动算不出的不算进分母），没数据返回 null，
    // 不拿 0% 冒充"很差"——0% 是"交了但全超期"，null 才是"还没数据"。
    const ontimeRows = await query<{ delivered: number; ontime: number }>(
      `SELECT COUNT(*) AS delivered,
              SUM(CASE WHEN DATE(delivered_at) <= deliver_deadline THEN 1 ELSE 0 END) AS ontime
         FROM orders
        WHERE status = 'delivered'
          AND delivered_at IS NOT NULL
          AND deliver_deadline IS NOT NULL
          AND delivered_at >= DATE_SUB(NOW(), INTERVAL 90 DAY)`,
    )
    const ontimeTotal = Number(ontimeRows[0]?.delivered ?? 0)
    const ontimeCount = Number(ontimeRows[0]?.ontime ?? 0)
    const ontimeRate = ontimeTotal > 0 ? Math.round((ontimeCount / ontimeTotal) * 1000) / 10 : null

    const t = totals[0] ?? {
      orders: 0,
      cancelled: 0,
      delivered: 0,
      booked_amount: 0,
      paid_amount: 0,
      deposit_amount: 0,
    }
    const validOrders = Number(t.orders) - Number(t.cancelled)
    const bookedAmount = Number(t.booked_amount ?? 0)
    const paidAmount = Number(t.paid_amount ?? 0)

    ok(res, {
      range: { from, to, days: Math.max(1, daysBetween(from, to) + 1) },
      totals: {
        orders: Number(t.orders ?? 0),
        validOrders,
        cancelled: Number(t.cancelled ?? 0),
        delivered: Number(t.delivered ?? 0),
        bookedAmount,
        paidAmount,
        depositAmount: Number(t.deposit_amount ?? 0),
        // 客单价按"有效订单"算，取消单不该出现在分母里
        avgTicket: validOrders > 0 ? Math.round(bookedAmount / validOrders) : 0,
        // 实收/应收 —— 这个比值比"营业额"更能反映现金流健康度
        collectionRate: bookedAmount > 0 ? Math.round((paidAmount / bookedAmount) * 1000) / 10 : 0,
      },
      byDay: byDay.map((r) => ({ date: r.date, orders: Number(r.orders), paid: Number(r.paid ?? 0) })),
      byPhotographer: byPhotographer.map((r) => ({
        photographer: r.photographer,
        orders: Number(r.orders),
        paid: Number(r.paid ?? 0),
        guests: Number(r.guests ?? 0),
      })),
      byPackage: byPackage.map((r) => ({ name: r.package_name, orders: Number(r.orders), paid: Number(r.paid ?? 0) })),
      byStatus: byStatus.map((r) => ({ status: r.status, count: Number(r.n) })),
      // 交期准时率（近 90 天已交付）；null = 还没有可核算的已交付单
      ontimeRate,
    })
  }),
)

function daysBetween(a: string, b: string): number {
  const ms = new Date(`${b}T00:00:00+08:00`).getTime() - new Date(`${a}T00:00:00+08:00`).getTime()
  return Math.round(ms / 86_400_000)
}
