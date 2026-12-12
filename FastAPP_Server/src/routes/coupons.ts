import { Router } from 'express'
import { z } from 'zod'
import { requireAuth, requirePhoneBound } from '../auth'
import { tenantId } from '../lib/tenant'
import { one, query, tx, txQuery } from '../db'
import { ApiError, h, ok } from '../http'
import { newId } from '../lib/id'
import { mapCoupon, type CouponRow } from '../lib/mappers'
import { todayStr } from '../lib/time'

export const couponsRouter = Router()

/**
 * 可领取的券：上架、在有效期内、还有库存、且不是券码券。
 * 券码券（code_only = 1）不出现在列表里 —— 它的可见性就是那段码本身。
 */
async function listAvailable(userId: string | null) {
  const rows = await query<CouponRow & { mine: number | null }>(
    `SELECT c.*, uc.id AS mine
       FROM coupons c
       LEFT JOIN user_coupons uc ON uc.coupon_id = c.id AND uc.user_id = ?
      WHERE c.active = 1 AND c.code_only = 0 AND c.valid_to >= ? AND (c.stock = 0 OR c.claimed < c.stock)
        AND c.tenant_id = ?
      ORDER BY c.id`,
    [userId, todayStr(), tenantId()],
  )
  return rows.map((r) => mapCoupon(r, { claimed: r.mine !== null }))
}

/** 我领取的券 */
async function listMine(userId: string) {
  const rows = await query<CouponRow & { used_at: string | null; uc_status: string }>(
    `SELECT c.*, uc.status AS uc_status, uc.used_at
       FROM user_coupons uc
       JOIN coupons c ON c.id = uc.coupon_id
      WHERE uc.user_id = ? AND c.tenant_id = ?
      ORDER BY uc.status = 'unused' DESC, c.valid_to`,
    [userId, tenantId()],
  )
  return rows.map((r) => mapCoupon(r, { claimed: true, used: r.uc_status === 'used' }))
}

/** GET /api/coupons → { available, mine } */
couponsRouter.get(
  '/',
  requireAuth,
  h(async (req, res) => {
    const userId = req.user!.id
    const [available, mine] = await Promise.all([listAvailable(userId), listMine(userId)])
    ok(res, { available, mine })
  }),
)

/** POST /api/coupons/:id/claim → { available, mine } */
couponsRouter.post(
  '/:id/claim',
  requireAuth,
  // 领券是写操作：游客（临时身份）先绑手机号，否则券跟着临时账号一起丢
  requirePhoneBound,
  h(async (req, res) => {
    const userId = req.user!.id
    const couponId = req.params.id as string

    // 库存检查与扣减必须在同一个事务里，并且用「带条件的原子 UPDATE」兜底：
    // 两个人同时点领取时，后到的那个 UPDATE 命中 0 行 → 已领完，不会超发。
    await tx(async (conn) => {
      // 先锁券行，把同一张券的并发领取串行化；券码券/库存/有效期都在锁内判断
      const [rows] = (await conn.query(
        'SELECT * FROM coupons WHERE id = ? AND active = 1 AND tenant_id = ? FOR UPDATE',
        [couponId, tenantId()],
      )) as unknown as [CouponRow[]]
      const coupon = rows[0]
      if (!coupon) throw ApiError.notFound('优惠券不存在', 'COUPON_NOT_FOUND')
      // 券码券不能被"领"，只能兑换 —— 否则知道 id 的人就能白拿
      if (coupon.code_only === 1) throw ApiError.badRequest('这张券需要输入券码兑换', 'CODE_ONLY')
      if (coupon.stock > 0 && coupon.claimed >= coupon.stock) {
        throw ApiError.conflict('这张券已经领完了', 'COUPON_SOLD_OUT')
      }
      if (coupon.valid_to < todayStr()) throw ApiError.conflict('优惠券已过期', 'COUPON_EXPIRED')
      // 开始日期：还没到 valid_from 的券不能提前领（否则会被先囤着，活动没开始就领空）
      if (coupon.valid_from && coupon.valid_from > todayStr()) {
        throw ApiError.conflict(`优惠券还没到开始领取时间（${coupon.valid_from} 起可领）`, 'COUPON_NOT_STARTED')
      }

      const [mine] = (await conn.query(
        'SELECT id FROM user_coupons WHERE user_id = ? AND coupon_id = ? LIMIT 1 FOR UPDATE',
        [userId, couponId],
      )) as unknown as [Array<{ id: string }>]
      if (mine[0]) throw ApiError.conflict('你已经领过这张券了', 'ALREADY_CLAIMED')

      // 原子扣库存：stock = 0 表示不限量；affectedRows = 0 说明刚好被别人抢完
      const [upd] = (await conn.query(
        'UPDATE coupons SET claimed = claimed + 1 WHERE id = ? AND (stock = 0 OR claimed < stock)',
        [couponId],
      )) as unknown as [{ affectedRows: number }]
      if (upd.affectedRows === 0) throw ApiError.conflict('这张券已经领完了', 'COUPON_SOLD_OUT')

      try {
        await conn.query('INSERT INTO user_coupons (id, user_id, coupon_id) VALUES (?, ?, ?)', [
          newId(),
          userId,
          couponId,
        ])
      } catch (err) {
        // 唯一键兜底：并发下同一用户重复提交（唯一键 uk_uc_user_coupon），事务回滚已扣的 claimed
        if ((err as { code?: string }).code === 'ER_DUP_ENTRY') {
          throw ApiError.conflict('你已经领过这张券了', 'ALREADY_CLAIMED')
        }
        throw err
      }
    })

    const [available, mine] = await Promise.all([listAvailable(userId), listMine(userId)])
    ok(res, { available, mine })
  }),
)

/**
 * POST /api/coupons/redeem { code } —— 券码核销
 * 两种码都走这里：
 *   ① coupon_codes（批量生成的码，一码一券）
 *   ② coupons.code（券码券，一张券对应一个固定码，可被多个人用，直到库存/有效期用完）
 * 券码是全系统唯一凭据，必须在一个事务里"先锁后改"，否则两个人同时核销会都成功。
 */
couponsRouter.post(
  '/redeem',
  requireAuth,
  requirePhoneBound,
  h(async (req, res) => {
    const { code } = z.object({ code: z.string().min(4).max(32) }).parse(req.body)
    const userId = req.user!.id
    const normalized = code.trim().toUpperCase()

    const result = await tx(async (conn) => {
      const [rows] = (await conn.query(
        'SELECT code, coupon_id, status FROM coupon_codes WHERE code = ? AND tenant_id = ? FOR UPDATE',
        [normalized, tenantId()],
      )) as unknown as [Array<{ code: string; coupon_id: string; status: string }>]
      const row = rows[0]

      let couponId = row?.coupon_id ?? ''
      let fromCouponTable = false

      if (row) {
        if (row.status === 'used') throw ApiError.conflict('这个券码已被使用', 'CODE_USED')
      } else {
        // 没命中批量码，再看是不是券码券的固定码
        const [direct] = (await conn.query(
          'SELECT id FROM coupons WHERE code = ? AND code_only = 1 AND tenant_id = ? LIMIT 1',
          [normalized, tenantId()],
        )) as unknown as [Array<{ id: string }>]
        if (!direct[0]) throw ApiError.notFound('券码不存在', 'CODE_NOT_FOUND')
        couponId = direct[0].id
        fromCouponTable = true
      }

      const [couponRows] = (await conn.query(
        'SELECT * FROM coupons WHERE id = ? AND active = 1 AND tenant_id = ? FOR UPDATE',
        [couponId, tenantId()],
      )) as unknown as [CouponRow[]]
      const coupon = couponRows[0]
      if (!coupon) throw ApiError.conflict('券码对应的优惠券已下架', 'COUPON_INACTIVE')
      if (coupon.valid_to < todayStr()) throw ApiError.conflict('优惠券已过期', 'COUPON_EXPIRED')
      // 券码同理：未到开始日期不能核销，避免活动开始前券码被兑换走
      if (coupon.valid_from && coupon.valid_from > todayStr()) {
        throw ApiError.conflict(`优惠券还没到开始领取时间（${coupon.valid_from} 起可领）`, 'COUPON_NOT_STARTED')
      }
      if (coupon.stock > 0 && coupon.claimed >= coupon.stock) {
        throw ApiError.conflict('这张券已经兑完了', 'COUPON_SOLD_OUT')
      }

      const dup = await txQuery<{ id: string }>(
        conn,
        'SELECT id FROM user_coupons WHERE user_id = ? AND coupon_id = ? LIMIT 1',
        [userId, coupon.id],
      )
      if (dup.length) throw ApiError.conflict('你已经有一张同样的券了', 'ALREADY_CLAIMED')

      if (!fromCouponTable) {
        await conn.query('UPDATE coupon_codes SET status = ?, used_at = NOW(), used_by = ? WHERE code = ?', [
          'used',
          userId,
          normalized,
        ])
      }
      await conn.query('INSERT INTO user_coupons (id, user_id, coupon_id, code, status) VALUES (?, ?, ?, ?, ?)', [
        newId(),
        userId,
        coupon.id,
        normalized,
        'unused',
      ])
      const [upd] = (await conn.query(
        'UPDATE coupons SET claimed = claimed + 1 WHERE id = ? AND (stock = 0 OR claimed < stock)',
        [coupon.id],
      )) as unknown as [{ affectedRows: number }]
      if (upd.affectedRows === 0) throw ApiError.conflict('这张券已经兑完了', 'COUPON_SOLD_OUT')

      return { code: normalized, couponId: coupon.id, status: 'unused' as const }
    })

    ok(res, result)
  }),
)
