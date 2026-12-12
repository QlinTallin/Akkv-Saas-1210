import { Router } from 'express'
import { randomInt } from 'node:crypto'
import { z } from 'zod'
import { requireAdmin, requireAuth, requireMerchant } from '../auth'
import { exec, one, query } from '../db'
import { ApiError, h, ok } from '../http'
import { newId } from '../lib/id'
import { todayStr } from '../lib/time'

export const adminCouponsRouter = Router()

adminCouponsRouter.use(requireAuth, requireMerchant)

/** 券模板 + 统计：列表里直接看到"发了多少、用了几张"，运营不用自己数 */
adminCouponsRouter.get(
  '/',
  h(async (_req, res) => {
    const rows = await query<{
      id: string
      name: string
      type: 'amount' | 'percent'
      value: number
      min_amount: number
      valid_from: string
      valid_to: string
      target_type: string
      stock: number
      claimed: number
      active: number
      code_only: number | null
      code: string | null
      used: number | null
    }>(
      `SELECT c.*,
              (SELECT COUNT(*) FROM user_coupons uc WHERE uc.coupon_id = c.id AND uc.status = 'used') AS used
         FROM coupons c
        ORDER BY c.valid_to DESC, c.id`,
    )
    const codes = await query<{ coupon_id: string; total: number; unused: number }>(
      `SELECT coupon_id, COUNT(*) AS total, SUM(status = 'unused') AS unused
         FROM coupon_codes GROUP BY coupon_id`,
    )
    const codeMap = new Map(codes.map((c) => [c.coupon_id, c]))
    ok(
      res,
      rows.map((r) => ({
        id: r.id,
        name: r.name,
        type: r.type,
        value: r.value,
        minAmount: r.min_amount,
        validFrom: r.valid_from,
        validTo: r.valid_to,
        targetType: r.target_type,
        stock: r.stock,
        claimed: r.claimed,
        used: r.used ?? 0,
        active: r.active === 1,
        codeOnly: r.code_only === 1,
        code: r.code ?? null,
        codes: { total: Number(codeMap.get(r.id)?.total ?? 0), unused: Number(codeMap.get(r.id)?.unused ?? 0) },
      })),
    )
  }),
)

const COUPON_BODY = z.object({
  name: z.string().min(1).max(64),
  type: z.enum(['amount', 'percent']),
  // amount 是分（立减），percent 是折扣百分比（88 = 88 折）
  value: z.number().int().min(1).max(100000),
  minAmount: z.number().int().min(0).default(0),
  validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  targetType: z.enum(['zhengpian', 'changzhao', 'all']).default('all'),
  stock: z.number().int().min(0).max(100000).default(0),
  /** true = 券码券：不在客户列表里出现，只能靠 code 兑换 */
  codeOnly: z.boolean().default(false),
  code: z
    .string()
    .trim()
    .min(4)
    .max(32)
    .regex(/^[A-Za-z0-9-]+$/, '券码只能用字母、数字、短横线')
    .optional(),
})

adminCouponsRouter.post(
  '/',
  requireAdmin,
  h(async (req, res) => {
    const input = COUPON_BODY.parse(req.body)
    if (input.validTo < input.validFrom) throw ApiError.badRequest('有效期结束日不能早于开始日', 'BAD_RANGE')
    if (input.type === 'percent' && (input.value < 1 || input.value > 99)) {
      throw ApiError.badRequest('折扣百分比应在 1–99 之间（88 表示 88 折）', 'BAD_PERCENT')
    }
    // 券码券必须自带码，否则这张券永远无法被兑换到
    const code = input.code ? input.code.trim().toUpperCase() : null
    if (input.codeOnly && !code) throw ApiError.badRequest('券码券必须填写券码', 'CODE_REQUIRED')
    const id = `cp-${Date.now().toString(36)}`
    try {
      await exec(
        `INSERT INTO coupons (id, name, type, value, min_amount, valid_from, valid_to, target_type, stock, claimed, active, code_only, code)
         VALUES (?,?,?,?,?,?,?,?,?,0,1,?,?)`,
        [
          id,
          input.name,
          input.type,
          input.value,
          input.minAmount,
          input.validFrom,
          input.validTo,
          input.targetType,
          input.stock,
          input.codeOnly ? 1 : 0,
          code,
        ],
      )
    } catch (err) {
      // 券码上有唯一索引，重复时 MySQL 报 ER_DUP_ENTRY（errorHandler 会翻成 409，这里给更具体的话）
      if ((err as { code?: string }).code === 'ER_DUP_ENTRY') {
        throw ApiError.conflict('这个券码已经被别的券用掉了', 'CODE_DUPLICATE')
      }
      throw err
    }
    ok(res, { id })
  }),
)

adminCouponsRouter.patch(
  '/:id',
  requireAdmin,
  h(async (req, res) => {
    const id = req.params.id as string
    const body = z
      .object({
        active: z.boolean().optional(),
        stock: z.number().int().min(0).max(100000).optional(),
        validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        code: z.string().trim().min(4).max(32).nullable().optional(),
      })
      .parse(req.body)

    const row = await one<{ id: string }>('SELECT id FROM coupons WHERE id = ? LIMIT 1', [id])
    if (!row) throw ApiError.notFound('券不存在', 'COUPON_NOT_FOUND')

    const sets: string[] = []
    const params: unknown[] = []
    if (body.active !== undefined) {
      sets.push('active = ?')
      params.push(body.active ? 1 : 0)
    }
    if (body.stock !== undefined) {
      sets.push('stock = ?')
      params.push(body.stock)
    }
    if (body.validTo !== undefined) {
      sets.push('valid_to = ?')
      params.push(body.validTo)
    }
    if (body.code !== undefined) {
      sets.push('code = ?')
      params.push(body.code ? body.code.toUpperCase() : null)
    }
    if (sets.length === 0) throw ApiError.badRequest('没有要改的字段', 'EMPTY_PATCH')
    params.push(id)
    await exec(`UPDATE coupons SET ${sets.join(', ')} WHERE id = ?`, params)
    ok(res, { ok: true })
  }),
)

/**
 * DELETE /api/admin/coupons/:id —— 删掉建错的券
 * 只允许删"没人领过"的券：领过的券删掉，客户的优惠券页会出现指向不存在券的记录。
 * 已经发出去的券只能下架（PATCH active=false），保留可追溯。
 */
adminCouponsRouter.delete(
  '/:id',
  requireAdmin,
  h(async (req, res) => {
    const id = req.params.id as string
    const row = await one<{ id: string; claimed: number; name: string }>(
      'SELECT id, claimed, name FROM coupons WHERE id = ? LIMIT 1',
      [id],
    )
    if (!row) throw ApiError.notFound('券不存在', 'COUPON_NOT_FOUND')
    if (row.claimed > 0) {
      throw ApiError.conflict(`「${row.name}」已经被领取 ${row.claimed} 次，不能删除；请改为下架`, 'COUPON_IN_USE')
    }
    await exec('DELETE FROM coupons WHERE id = ?', [id])
    ok(res, { ok: true })
  }),
)

/** 这批码不用 O/0/I/1 —— 客户会照着手机屏幕手打，认错一个字符就是一次客诉 */
const ALPHABET = 'ACDEFGHJKLMNPQRTUVWXY3456789'

/** 券码总长度：8 位大写字母/数字，和前端展示、客服口播的长度约定一致 */
export const COUPON_CODE_LENGTH = 8

/**
 * 生成随机券码片段。必须用 crypto 而不是 Math.random：
 * Math.random 是可预测的伪随机，券码等于可被推算的「准公开信息」；
 * crypto.randomInt 用系统 CSPRNG，且天然避免 Math.floor 取模的边界偏差。
 */
export function randomCouponCode(length = COUPON_CODE_LENGTH): string {
  let out = ''
  for (let i = 0; i < length; i += 1) out += ALPHABET[randomInt(ALPHABET.length)]
  return out
}

/** 保留后台配置的前缀，用随机字符补足到 8 位（前缀本身由 schema 限制为 A-Z0-9） */
export function couponCodeWithPrefix(prefix: string): string {
  const p = prefix.slice(0, COUPON_CODE_LENGTH)
  return p + randomCouponCode(COUPON_CODE_LENGTH - p.length)
}

/** GET /api/admin/coupons/:id/codes → 最近 200 个码 */
adminCouponsRouter.get(
  '/:id/codes',
  h(async (req, res) => {
    const id = req.params.id as string
    const rows = await query<{ code: string; status: string; used_at: string | null }>(
      'SELECT code, status, used_at FROM coupon_codes WHERE coupon_id = ? ORDER BY code LIMIT 200',
      [id],
    )
    ok(res, rows)
  }),
)

/**
 * POST /api/admin/coupons/:id/codes → 批量生成 CDK
 *
 * 券码是"只认码不认人"的发放方式：漫展现场发卡片、印在物料上，
 * 谁拿到谁用。与"领券中心"的公开券走同一张 coupons 模板。
 */
adminCouponsRouter.post(
  '/:id/codes',
  requireAdmin,
  h(async (req, res) => {
    const id = req.params.id as string
    const body = z
      .object({
        count: z.number().int().min(1).max(500),
        prefix: z.string().regex(/^[A-Z0-9]{1,8}$/).default('QZP'),
      })
      .parse(req.body)

    const row = await one<{ id: string }>('SELECT id FROM coupons WHERE id = ? LIMIT 1', [id])
    if (!row) throw ApiError.notFound('券不存在', 'COUPON_NOT_FOUND')

    const created: string[] = []
    for (let i = 0; i < body.count; i += 1) {
      let code = ''
      let inserted = false
      // 撞码最多重试 5 次：券码空间是 31^8，正常几乎不可能连续撞；
      // 连续 5 次都撞说明数据库里有异常数据或码空间被前缀压缩，直接报错让运营排查。
      for (let attempt = 0; attempt < 5; attempt += 1) {
        code = couponCodeWithPrefix(body.prefix)
        try {
          await exec('INSERT INTO coupon_codes (code, coupon_id, status) VALUES (?,?,\'unused\')', [code, id])
          inserted = true
          break
        } catch (e) {
          // 撞码就重试；其他错误要抛出去，不能静默吞掉
          if ((e as { code?: string }).code !== 'ER_DUP_ENTRY') throw e
        }
      }
      if (!inserted) throw ApiError.conflict('券码生成连续冲突，请稍后重试', 'CODE_GENERATE_FAILED')
      created.push(code)
    }
    ok(res, { created: created.length, codes: created })
  }),
)

/**
 * POST /api/admin/coupons/:id/grant → 手工发一张给某个手机号
 *
 * 用于"客户投诉补偿""现场漏发"这类只能人工处理的情况。
 */
adminCouponsRouter.post(
  '/:id/grant',
  requireAdmin,
  h(async (req, res) => {
    const id = req.params.id as string
    const body = z.object({ phone: z.string().regex(/^1[3-9]\d{9}$/) }).parse(req.body)

    const coupon = await one<{ id: string; stock: number; claimed: number }>(
      'SELECT id, stock, claimed FROM coupons WHERE id = ? LIMIT 1',
      [id],
    )
    if (!coupon) throw ApiError.notFound('券不存在', 'COUPON_NOT_FOUND')
    if (coupon.stock > 0 && coupon.claimed >= coupon.stock) {
      throw ApiError.conflict('这张券的库存已经发完了', 'COUPON_SOLD_OUT')
    }

    const user = await one<{ id: string }>('SELECT id FROM users WHERE phone = ? LIMIT 1', [body.phone])
    if (!user) throw ApiError.notFound('这个手机号还没有账号（让他先用小程序登录一次）', 'USER_NOT_FOUND')

    try {
      await exec('INSERT INTO user_coupons (id, user_id, coupon_id, claimed_at) VALUES (?,?,?,NOW())', [
        newId(),
        user.id,
        id,
      ])
    } catch (e) {
      if ((e as { code?: string }).code === 'ER_DUP_ENTRY') {
        throw ApiError.conflict('这个账号已经领过这张券了', 'ALREADY_CLAIMED')
      }
      throw e
    }
    await exec('UPDATE coupons SET claimed = claimed + 1 WHERE id = ?', [id])
    ok(res, { ok: true, phone: body.phone, today: todayStr() })
  }),
)
