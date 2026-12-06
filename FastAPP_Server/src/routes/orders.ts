import { Router } from 'express'
import { z } from 'zod'
import { requireAuth, requirePhoneBound } from '../auth'
import { exec, one, query, tx, txQuery } from '../db'
import { ApiError, h, ok } from '../http'
import { newId, newOrderNo } from '../lib/id'
import { mapOrder, type OrderRow } from '../lib/mappers'
import { computeDeadlines, withDeadline } from '../lib/deadline'
import { pluginFsName } from '../lib/plugin'
import { readPolicies, type ReadPolicies } from '../lib/policies'
import { calcAmounts, couponDiscount, subtotalOf, type DepositRule } from '../lib/money'
import { assertTransition, type OrderStatus } from '../lib/order-status'
import { selectSubmitNextStatus } from '../lib/orderFlow'
import { addReferences, canAddReferences, listReferences, referenceBodySchema } from '../lib/references'
import { diffDays, isDate, minutesOf, todayStr } from '../lib/time'
import { bookSlot, releaseSlot } from '../services/schedule'
import { buildPayParams, createJsapiPrepay, isWxpayConfigured } from '../lib/wxpay'
import { sendOrderCreatedMail } from '../lib/mail'
import {
  assertCustomerOwnsOrder,
  customerMessageSchema,
  messageStageOf,
  toCustomerMessage,
  toCustomerMessages,
  type CustomerMessageView,
} from '../lib/orderMessages'

export const ordersRouter = Router()

const ORDER_FIELDS = `id, order_no, user_id, photographer, status, service_type, package_id, package_name,
  package_price, guest_count, total_amount, deposit_amount, balance_amount, discount_amount, paid_amount,
  scheduled_date, slot_start, slot_end, duration_min, buffer_min, location_type, location_detail, contact_name, contact_phone,
  contact_wechat, coupon_id, download_url, site_map_url, retouch_images, note,
  started_at, shoot_ended_at, delivered_at, finalized_at,
  select_deadline, deliver_deadline, promised_at, accepted_at, promise_change_at, created_at, updated_at`

async function loadOrder(id: string): Promise<OrderRow | null> {
  return one<OrderRow>(`SELECT ${ORDER_FIELDS} FROM orders WHERE id = ? LIMIT 1`, [id])
}

/**
 * 客户视角的订单：成品链接只在「已交付」才给（bug3）。
 * 商家删掉 final 文件后 orders.download_url 可能残留旧地址，
 * 客户在选图阶段就看到"取件链接/成品"——这里交付前直接不给该字段，
 * 前端也就没有可兜底成假链接的输入。
 */
function customerOrderView(row: OrderRow): ReturnType<typeof mapOrder> {
  const view = mapOrder(row)
  if (view.status !== 'delivered') delete view.downloadUrl
  return view
}

/** 客户视角的单条订单留言（只查客户需要的三列，created_by 等内部字段不外泄） */
async function messagesOfOrder(orderId: string): Promise<CustomerMessageView[]> {
  const rows = await query<{ sender: string; body: string; created_at: string }>(
    'SELECT sender, body, created_at FROM order_messages WHERE order_id = ? ORDER BY created_at ASC, id ASC',
    [orderId],
  )
  return toCustomerMessages(rows)
}

/** 订单列表一次取回所有单的留言（避免 N+1），给小程序算"有 N 条新回复"红点 */
async function messagesOfOrders(orderIds: string[]): Promise<Map<string, CustomerMessageView[]>> {
  const map = new Map<string, CustomerMessageView[]>()
  for (const id of orderIds) map.set(id, [])
  if (!orderIds.length) return map
  const rows = await query<{ order_id: string; sender: string; body: string; created_at: string }>(
    `SELECT order_id, sender, body, created_at FROM order_messages
     WHERE order_id IN (${orderIds.map(() => '?').join(',')}) ORDER BY created_at ASC, id ASC`,
    orderIds,
  )
  for (const row of rows) map.get(row.order_id)?.push(toCustomerMessage(row))
  return map
}

/** 工作室「客户约定」：交期默认天数从这里取（套系没单独配时回落到这里） */
async function loadPolicies(): Promise<ReadPolicies> {
  const row = await one<{ v: unknown }>('SELECT v FROM settings WHERE k = ? LIMIT 1', ['policies'])
  return readPolicies(row?.v)
}

async function loadDepositRule(): Promise<DepositRule> {
  const row = await one<{ v: unknown }>('SELECT v FROM settings WHERE k = ? LIMIT 1', ['payment'])
  if (!row) return { rate: 0.3, minDepositCents: 0 }
  const raw = typeof row.v === 'string' ? JSON.parse(row.v) : row.v
  const o = (raw ?? {}) as { depositRate?: number; minDepositCents?: number }
  return {
    rate: typeof o.depositRate === 'number' ? o.depositRate : 0.3,
    minDepositCents: typeof o.minDepositCents === 'number' ? o.minDepositCents : 0,
  }
}

function isMerchant(role: string): boolean {
  return role === 'admin' || role === 'photographer'
}

// ------------------------------------------------------------
// GET /api/orders?status=xxx —— 我的订单
// ------------------------------------------------------------
ordersRouter.get(
  '/',
  requireAuth,
  // 游客只能浏览套系/排期；"我的订单"要绑手机号（否则换设备身份就丢）
  requirePhoneBound,
  h(async (req, res) => {
    const status = String(req.query.status ?? '').trim()
    const params: unknown[] = [req.user!.id]
    let sql = `SELECT ${ORDER_FIELDS} FROM orders WHERE user_id = ?`
    if (status) {
      sql += ' AND status = ?'
      params.push(status)
    }
    sql += ' ORDER BY created_at DESC LIMIT 100'
    const rows = await query<OrderRow>(sql, params)
    // deadlineState 是派生值（不落库）：列表和详情用同一套算法；
    // messages 给小程序算"有 N 条新回复"红点（客户视角只有 sender/body/createdAt）
    const orders = rows.map((row) => withDeadline(customerOrderView(row)))
    const messages = await messagesOfOrders(orders.map((order) => order.id))
    ok(
      res,
      orders.map((order) => ({ ...order, messages: messages.get(order.id) ?? [] })),
    )
  }),
)

// ------------------------------------------------------------
// GET /api/orders/:id
// ------------------------------------------------------------
ordersRouter.get(
  '/:id',
  requireAuth,
  requirePhoneBound,
  h(async (req, res) => {
    const order = await loadOrder(req.params.id as string)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    if (order.user_id !== req.user!.id && !isMerchant(req.user!.role)) {
      throw ApiError.forbidden('无权查看这个订单', 'NOT_ORDER_OWNER')
    }
    ok(res, { ...withDeadline(customerOrderView(order)), messages: await messagesOfOrder(order.id) })
  }),
)

// ------------------------------------------------------------
// POST /api/orders/:id/messages —— 客户给工作室留言（小程序「与工作室沟通」）
//
// 后台的 /api/admin/orders/:id/messages 是工作室视角；这条是客户视角：
//   - 只能发给自己的单（别人的单一律 403，不区分"不存在"，避免探测单号）；
//   - stage 由服务端按订单当前状态映射，不让前端传；
//   - 返回客户视角消息（sender/body/createdAt），并写一条 order_logs 供后台时间线。
// ------------------------------------------------------------
ordersRouter.post(
  '/:id/messages',
  requireAuth,
  requirePhoneBound,
  h(async (req, res) => {
    const id = req.params.id as string
    const { body } = customerMessageSchema.parse(req.body ?? {})
    const order = await loadOrder(id)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    assertCustomerOwnsOrder(order.user_id, req.user!)
    const stage = messageStageOf(order.status)
    const messageId = newId()
    await tx(async (conn) => {
      await conn.query(
        'INSERT INTO order_messages (id, order_id, stage, sender, body, created_by) VALUES (?,?,?,?,?,?)',
        [messageId, id, stage, 'customer', body, req.user!.id],
      )
      await conn.query('INSERT INTO order_logs (id, order_id, action, actor_id, payload) VALUES (?,?,?,?,?)', [
        newId(),
        id,
        'customer_message',
        req.user!.id,
        JSON.stringify({ stage }),
      ])
    })
    const row = await one<{ sender: string; body: string; created_at: string }>(
      'SELECT sender, body, created_at FROM order_messages WHERE id = ?',
      [messageId],
    )
    ok(res, toCustomerMessage(row ?? { sender: 'customer', body, created_at: '' }))
  }),
)

// ------------------------------------------------------------
// 参考资料（bug5）：客户与商家互传参考图 + 文字想法，双方读同一份
//   GET  /api/orders/:id/references  客户看自己的单（商家也可读，桌面同接口）
//   POST /api/orders/:id/references  客户上传（商家走 /api/admin/orders/:id/references）
// 数据复用 order_files(kind='reference') + order_messages(stage='brief')
// ------------------------------------------------------------
ordersRouter.get(
  '/:id/references',
  requireAuth,
  requirePhoneBound,
  h(async (req, res) => {
    const order = await loadOrder(req.params.id as string)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    if (order.user_id !== req.user!.id && !isMerchant(req.user!.role)) {
      throw ApiError.forbidden('无权查看这个订单的参考资料', 'NOT_ORDER_OWNER')
    }
    ok(res, await listReferences(order.id))
  }),
)

ordersRouter.post(
  '/:id/references',
  requireAuth,
  requirePhoneBound,
  h(async (req, res) => {
    const body = referenceBodySchema.parse(req.body ?? {})
    const order = await loadOrder(req.params.id as string)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    // 客户只能传自己的单；商家侧有 /api/admin/orders/:id/references，走后台权限链
    assertCustomerOwnsOrder(order.user_id, req.user!)
    if (!canAddReferences(order.user_id, req.user!)) {
      throw ApiError.forbidden('只有客户本人可以上传参考资料', 'NOT_ORDER_OWNER')
    }
    const written = await addReferences(order.id, req.user!, body)
    ok(res, { ...(await listReferences(order.id)), fileIds: written.fileIds, noteId: written.noteId })
  }),
)

// ------------------------------------------------------------
// POST /api/orders —— 创建订单
// 重点：金额一律服务端重算，不信前端传来的数字
// ------------------------------------------------------------
const createSchema = z.object({
  photographer: z.enum(['qinglin', 'xiaqi']),
  serviceType: z.enum(['zhengpian', 'changzhao']),
  packageId: z.string().min(1),
  guestCount: z.number().int().min(1).max(30),
  scheduledDate: z.string(),
  slotStart: z.string().regex(/^\d{2}:\d{2}$/),
  slotEnd: z.string().regex(/^\d{2}:\d{2}$/),
  locationType: z.enum(['outdoor', 'comic_con']),
  locationDetail: z.string().max(255).default(''),
  contactName: z.string().min(1).max(32),
  contactPhone: z.string().regex(/^1[3-9]\d{9}$/, '手机号格式不正确'),
  contactWechat: z.string().max(64).optional(),
  couponId: z.string().optional(),
  note: z.string().max(500).optional(),
})

ordersRouter.post(
  '/',
  requireAuth,
  // 产品决策：禁止游客下单。游客下单会落到临时账号，换设备就查不到单，
  // 必须先绑手机号升级成正式客户账号（403 LOGIN_REQUIRED）。
  requirePhoneBound,
  h(async (req, res) => {
    const input = createSchema.parse(req.body)
    if (!isDate(input.scheduledDate)) throw ApiError.badRequest('拍摄日期格式不正确', 'BAD_DATE')
    if (input.scheduledDate < todayStr()) throw ApiError.badRequest('不能预约过去的日期', 'DATE_IN_PAST')

    const pkg = await one<
      {
        id: string
        name: string
        price: number
        price_xiaqi: number | null
        per_person: number
        min_guests: number
        service_type: string
        active: number
        duration_min: number | null
        buffer_min: number | null
        sla_select_days: number | null
        sla_deliver_days: number | null
      }
    >(
      'SELECT id, name, price, price_xiaqi, per_person, min_guests, service_type, active, duration_min, buffer_min, sla_select_days, sla_deliver_days FROM packages WHERE id = ? LIMIT 1',
      [input.packageId],
    )
    if (!pkg || pkg.active !== 1) throw ApiError.notFound('套餐不存在或已下架', 'PACKAGE_NOT_FOUND')
    if (pkg.service_type !== input.serviceType) {
      throw ApiError.badRequest('套餐类型与接单类型不一致', 'SERVICE_TYPE_MISMATCH')
    }
    if (pkg.per_person === 1 && input.guestCount < pkg.min_guests) {
      throw ApiError.badRequest(`这个套餐至少 ${pkg.min_guests} 人起`, 'MIN_GUESTS')
    }
    if (pkg.per_person !== 1 && input.guestCount > 1 && pkg.service_type === 'zhengpian') {
      throw ApiError.badRequest('该套餐不支持多人，请选择团片套餐', 'NOT_PER_PERSON')
    }

    const subtotal = subtotalOf(
      { price: pkg.price, priceXiaqi: pkg.price_xiaqi, perPerson: pkg.per_person === 1 },
      input.photographer,
      input.guestCount,
    )

    // 优惠券：必须是本人未用、未过期、且适用于本单
    let discount = 0
    let usedCouponId: string | null = null
    if (input.couponId) {
      const uc = await one<
        { id: string; status: string; coupon_id: string }
      >('SELECT id, status, coupon_id FROM user_coupons WHERE user_id = ? AND coupon_id = ? LIMIT 1', [
        req.user!.id,
        input.couponId,
      ])
      if (!uc) throw ApiError.badRequest('优惠券不存在', 'COUPON_NOT_FOUND')
      if (uc.status === 'used') throw ApiError.conflict('这张券已经用过了', 'COUPON_USED')
      const coupon = await one<
        { id: string; type: 'amount' | 'percent'; value: number; min_amount: number; target_type: string; valid_to: string }
      >('SELECT id, type, value, min_amount, target_type, valid_to FROM coupons WHERE id = ? LIMIT 1', [input.couponId])
      if (!coupon) throw ApiError.badRequest('优惠券不存在', 'COUPON_NOT_FOUND')
      if (coupon.valid_to < todayStr()) throw ApiError.conflict('优惠券已过期', 'COUPON_EXPIRED')
      if (coupon.target_type !== 'all' && coupon.target_type !== input.serviceType) {
        throw ApiError.badRequest('这张券不适用于当前套餐', 'COUPON_NOT_APPLICABLE')
      }
      discount = couponDiscount(
        { id: coupon.id, type: coupon.type, value: coupon.value, minAmount: coupon.min_amount },
        subtotal,
      )
      if (discount <= 0) throw ApiError.badRequest('未满足用券门槛', 'COUPON_THRESHOLD')
      usedCouponId = coupon.id
    }

    const amounts = calcAmounts(subtotal, discount, await loadDepositRule())
    // 交期承诺：下单就把两个截止日算好写进订单（套系值 ?? 工作室默认，基准是拍摄日）。
    // 这只是"系统按 SLA 算出来的日期"，商家点「确认交期」后才写 promised_at，
    // 客户点「确认接受」后才写 accepted_at —— 两个时刻分开，才有双向确认。
    const deadlines = computeDeadlines(
      input.scheduledDate,
      { slaSelectDays: pkg.sla_select_days, slaDeliverDays: pkg.sla_deliver_days },
      await loadPolicies(),
    )
    const orderId = newId()
    const orderNo = newOrderNo()

    await tx(async (conn) => {
      // 先占时段再插单：两个人同时点"提交"，第二个人会在这里被拦住
      await bookSlot(conn, {
        date: input.scheduledDate,
        photographer: input.photographer,
        slotStart: input.slotStart,
        slotEnd: input.slotEnd,
        durationMin: pkg.duration_min ?? 120,
        bufferMin: pkg.buffer_min ?? 30,
      })

      await conn.query(
        `INSERT INTO orders (
          id, order_no, user_id, photographer, status, service_type, package_id, package_name, package_price,
          guest_count, total_amount, deposit_amount, balance_amount, discount_amount, paid_amount,
          scheduled_date, slot_start, slot_end, duration_min, buffer_min, location_type, location_detail,
          contact_name, contact_phone, contact_wechat, coupon_id, note, select_deadline, deliver_deadline
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          orderId,
          orderNo,
          req.user!.id,
          input.photographer,
          'pending_deposit',
          input.serviceType,
          pkg.id,
          pkg.name,
          pkg.price,
          input.guestCount,
          amounts.total,
          amounts.deposit,
          amounts.balance,
          amounts.discount,
          input.scheduledDate,
          input.slotStart,
          input.slotEnd,
          // 手排时段时，客户选的 slotEnd - slotStart 才是这场真正占的时长
          Math.max(0, minutesOf(input.slotEnd) - minutesOf(input.slotStart)) || (pkg.duration_min ?? 0),
          pkg.buffer_min ?? 0,
          input.locationType,
          input.locationDetail ?? '',
          input.contactName,
          input.contactPhone,
          input.contactWechat ?? null,
          usedCouponId,
          input.note ?? null,
          deadlines.selectDeadline,
          deadlines.deliverDeadline,
        ],
      )

      if (usedCouponId) {
        // 参数顺序＝SQL 里 ? 的顺序：order_id 在前，user_id 在后。
        // 写反过一次，条件永不命中 → 券永远不被标记 used → 同一张券可以无限次下单。
        const [couponRes] = await conn.query(
          'UPDATE user_coupons SET status = ?, used_at = NOW(), order_id = ? WHERE user_id = ? AND coupon_id = ? AND status = ?',
          ['used', orderId, req.user!.id, usedCouponId, 'unused'],
        )
        if (!(couponRes as { affectedRows?: number }).affectedRows) {
          throw ApiError.conflict('这张券已经用过了', 'COUPON_USED')
        }
      }

      await conn.query('INSERT INTO order_logs (id, order_id, action, actor_id, payload) VALUES (?,?,?,?,?)', [
        newId(),
        orderId,
        'create',
        req.user!.id,
        JSON.stringify({ total: amounts.total, deposit: amounts.deposit, discount: amounts.discount }),
      ])
    })

    const created = await loadOrder(orderId)
    // 新订单邮件通知：异步触发，SMTP 挂了/没配置都不能拖慢客户下单（内部自己吞异常 + 记 mail_skipped）
    void sendOrderCreatedMail(orderId).catch(() => undefined)
    ok(res, withDeadline(customerOrderView(created!)))
  }),
)

// ------------------------------------------------------------
// PATCH /api/orders/:id —— 客户只能改备注 / 取消
// ------------------------------------------------------------
const patchSchema = z.object({
  note: z.string().max(500).optional(),
  status: z.literal('cancelled').optional(),
})

ordersRouter.patch(
  '/:id',
  requireAuth,
  requirePhoneBound,
  h(async (req, res) => {
    const patch = patchSchema.parse(req.body ?? {})
    const id = req.params.id as string
    const order = await loadOrder(id)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    if (order.user_id !== req.user!.id) throw ApiError.forbidden('只能修改自己的订单', 'NOT_ORDER_OWNER')

    if (patch.status === 'cancelled') {
      const from = order.status as OrderStatus
      assertTransition(from, 'cancelled', 'customer')
      // 拍摄前 3 天内取消提示（产品规则在 policies 里写明了，这里只做拦截说明）
      const daysToShoot = diffDays(order.scheduled_date, todayStr())
      if (from === 'waiting_shoot' && daysToShoot >= 0 && daysToShoot < 3) {
        // 不硬拦，交给商家决定退款，但记一条日志方便回溯
        await exec('INSERT INTO order_logs (id, order_id, action, actor_id, payload) VALUES (?,?,?,?,?)', [
          newId(),
          id,
          'cancel_within_3_days',
          req.user!.id,
          JSON.stringify({ daysToShoot }),
        ])
      }
      await tx(async (conn) => {
        await conn.query('UPDATE orders SET status = ? WHERE id = ?', ['cancelled', id])
        // 券退回、时段释放：这两件事任何一件漏了都会产生"占着不用的档期"
        await conn.query(
          'UPDATE user_coupons SET status = ?, used_at = NULL, order_id = NULL WHERE order_id = ? AND status = ?',
          ['unused', id, 'used'],
        )
      })
      await releaseSlot(order.scheduled_date, order.photographer, order.slot_start)
      await exec('INSERT INTO order_logs (id, order_id, action, actor_id) VALUES (?,?,?,?)', [
        newId(),
        id,
        'cancel',
        req.user!.id,
      ])
    }

    if (patch.note !== undefined) {
      await exec('UPDATE orders SET note = ? WHERE id = ?', [patch.note, id])
    }

    const updated = await loadOrder(id)
    ok(res, customerOrderView(updated!))
  }),
)

// ------------------------------------------------------------
// POST /api/orders/:id/pay { stage: 'deposit' | 'balance' }
// ------------------------------------------------------------
ordersRouter.post(
  '/:id/pay',
  requireAuth,
  requirePhoneBound,
  h(async (req, res) => {
    const { stage } = z.object({ stage: z.enum(['deposit', 'balance']) }).parse(req.body)
    const id = req.params.id as string
    const order = await loadOrder(id)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    if (order.user_id !== req.user!.id) throw ApiError.forbidden('只能支付自己的订单', 'NOT_ORDER_OWNER')

    if (stage === 'deposit' && order.status !== 'pending_deposit') {
      throw ApiError.conflict('当前状态不需要支付定金', 'STAGE_CLOSED')
    }
    if (stage === 'balance' && order.status !== 'pending_balance') {
      throw ApiError.conflict('当前状态不需要支付尾款', 'STAGE_CLOSED')
    }

    const amount = stage === 'deposit' ? order.deposit_amount : order.balance_amount
    if (amount <= 0) throw ApiError.conflict('应付款为 0，无需支付', 'NOTHING_TO_PAY')

    const user = await one<{ openid: string | null }>('SELECT openid FROM users WHERE id = ? LIMIT 1', [order.user_id])
    if (!user?.openid) {
      throw ApiError.badRequest('当前账号不是微信登录，无法在线支付；请用微信登录或让商家线下收款', 'PAY_NEED_WECHAT_LOGIN')
    }
    if (!isWxpayConfigured()) {
      throw new ApiError(
        503,
        '微信支付未配置。内网测试请让商家端用「确认线下收款」把订单推进到下一状态。',
        'PAY_NOT_CONFIGURED',
      )
    }

    const existed = await one<{ status: string }>('SELECT status FROM payments WHERE order_id = ? AND stage = ? LIMIT 1', [
      id,
      stage,
    ])
    if (existed?.status === 'paid') throw ApiError.conflict('这一笔已经支付过了', 'ALREADY_PAID')

    const prepay = await createJsapiPrepay({
      openid: user.openid,
      outTradeNo: `${order.order_no}${stage === 'deposit' ? 'D' : 'B'}`.slice(0, 32),
      description: `${order.package_name}${stage === 'deposit' ? '定金' : '尾款'}`,
      amountCents: amount,
    })

    const paymentId = newId()
    await exec(
      `INSERT INTO payments (id, order_id, stage, amount, provider, status, prepay_id)
       VALUES (?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE prepay_id = VALUES(prepay_id), amount = VALUES(amount), status = 'created'`,
      [paymentId, id, stage, amount, 'wechat', 'created', prepay.prepayId],
    )

    ok(res, buildPayParams(prepay.prepayId))
  }),
)

// ------------------------------------------------------------
// POST /api/orders/:id/feedback —— 客户提修改意见（返修通道）
// 与"聊天"分开：这是正式的一次返修诉求，会累加 revision_count，
// 摄影按次数收费（默认前三次免费）。完单时这些内容一并清理。
// ------------------------------------------------------------
ordersRouter.post(
  '/:id/feedback',
  requireAuth,
  requirePhoneBound,
  h(async (req, res) => {
    const id = req.params.id as string
    const body = z
      .object({
        body: z.string().trim().min(1).max(1000),
        stage: z.enum(['brief', 'prepare', 'shoot', 'retouch', 'deliver', 'after']).default('retouch'),
      })
      .parse(req.body)

    const order = await loadOrder(id)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    if (order.user_id !== req.user!.id) throw ApiError.forbidden('只能对自己的订单提意见', 'NOT_ORDER_OWNER')
    if (order.status === 'delivered' || order.status === 'cancelled') {
      throw ApiError.conflict('订单已结束，不能再提修改意见', 'ORDER_CLOSED')
    }

    await tx(async (conn) => {
      await conn.query(
        'INSERT INTO order_messages (id, order_id, stage, sender, body, created_by) VALUES (?,?,?,?,?,?)',
        [newId(), id, body.stage, 'customer', body.body, req.user!.id],
      )
      await conn.query('UPDATE orders SET revision_count = revision_count + 1 WHERE id = ?', [id])
      await conn.query('INSERT INTO order_logs (id, order_id, action, actor_id) VALUES (?,?,?,?)', [
        newId(),
        id,
        'revision_request',
        req.user!.id,
      ])
    })

    const updated = await loadOrder(id)
    ok(res, customerOrderView(updated!))
  }),
)

// ------------------------------------------------------------
// 交期承诺 + 双向确认（客户侧）
//
// 商家先 PATCH /api/admin/orders/:id/promise 确认交期（写 promised_at），
// 客户再 POST accept-promise 确认接受（写 accepted_at），才算"双方说好"。
// 客户觉得日期不合适可以 request-change：写一条 order_messages + promise_change_at，
// 商家改期后 accepted_at 会清空（那条规则在 admin 路由里），客户重新确认。
// ------------------------------------------------------------

ordersRouter.post(
  '/:id/accept-promise',
  requireAuth,
  requirePhoneBound,
  h(async (req, res) => {
    const id = req.params.id as string
    const order = await loadOrder(id)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    // 只能确认自己的单：商家不能替客户点"确认接受"（双向确认的意义就在这）
    if (order.user_id !== req.user!.id) throw ApiError.forbidden('只能确认自己的订单', 'NOT_ORDER_OWNER')
    if (!order.promised_at) {
      throw ApiError.conflict('工作室还没确认交期，暂时无法确认', 'NOT_PROMISED')
    }
    await tx(async (conn) => {
      // 确认即视为已处理改期申请：清掉 promise_change_at，状态回到 accepted
      await conn.query('UPDATE orders SET accepted_at = NOW(3), promise_change_at = NULL WHERE id = ?', [id])
      await conn.query('INSERT INTO order_logs (id, order_id, action, actor_id) VALUES (?,?,?,?)', [
        newId(),
        id,
        'promise_accepted',
        req.user!.id,
      ])
    })
    const updated = await loadOrder(id)
    ok(res, withDeadline(customerOrderView(updated!)))
  }),
)

const requestChangeSchema = z.object({
  note: z.string().trim().min(1, '请说明想改到什么时候').max(500),
})

ordersRouter.post(
  '/:id/request-change',
  requireAuth,
  requirePhoneBound,
  h(async (req, res) => {
    const id = req.params.id as string
    const body = requestChangeSchema.parse(req.body ?? {})
    const order = await loadOrder(id)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    if (order.user_id !== req.user!.id) throw ApiError.forbidden('只能对自己的订单申请改期', 'NOT_ORDER_OWNER')
    if (!order.promised_at) throw ApiError.conflict('工作室还没确认交期，暂时没有可改的日期', 'NOT_PROMISED')
    if (order.status === 'delivered' || order.status === 'cancelled') {
      throw ApiError.conflict('订单已结束，不能再申请改期', 'ORDER_CLOSED')
    }

    await tx(async (conn) => {
      await conn.query(
        'INSERT INTO order_messages (id, order_id, stage, sender, body, created_by) VALUES (?,?,?,?,?,?)',
        [newId(), id, messageStageOf(order.status), 'customer', body.note, req.user!.id],
      )
      await conn.query('UPDATE orders SET promise_change_at = NOW(3) WHERE id = ?', [id])
      await conn.query('INSERT INTO order_logs (id, order_id, action, actor_id, payload) VALUES (?,?,?,?,?)', [
        newId(),
        id,
        'promise_change_requested',
        req.user!.id,
        JSON.stringify({ note: body.note }),
      ])
    })

    const updated = await loadOrder(id)
    ok(res, withDeadline(customerOrderView(updated!)))
  }),
)

// ------------------------------------------------------------
// POST /api/orders/:id/retouch-confirm —— 客户确认试修图
// ------------------------------------------------------------
ordersRouter.post(
  '/:id/retouch-confirm',
  requireAuth,
  requirePhoneBound,
  h(async (req, res) => {
    const id = req.params.id as string
    const order = await loadOrder(id)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    if (order.user_id !== req.user!.id) throw ApiError.forbidden('只能确认自己的订单', 'NOT_ORDER_OWNER')

    assertTransition(order.status as OrderStatus, 'pending_balance', 'customer')
    await tx(async (conn) => {
      await conn.query('UPDATE orders SET status = ?, paid_amount = paid_amount WHERE id = ?', ['pending_balance', id])
      await conn.query('INSERT INTO order_logs (id, order_id, action, actor_id) VALUES (?,?,?,?)', [
        newId(),
        id,
        'retouch_confirm',
        req.user!.id,
      ])
    })
    const updated = await loadOrder(id)
    ok(res, customerOrderView(updated!))
  }),
)

// ------------------------------------------------------------
// 选图（客户在小程序里挑 preview 图，提交给工作室进 LrC）
//
// 表 order_selections 由 017 迁移建好，商家端 GET /api/admin/orders/:id/full
// 与 LrC 插件都按 file_name 读它；本次只补客户侧"读待选图 / 写选择"两条接口，
// 不动订单状态机（选完图仍由商家推进到试修）。
// ------------------------------------------------------------
interface PreviewFileRow {
  id: string
  kind: string
  name: string | null
  fs_name: string | null
  url: string | null
  created_at: string
}

interface SelectionRow {
  file_name: string
  picked: number
  created_at: string
}

const selectSchema = z.object({
  // 传的是与 LrC 本地文件比对用的 fileName（后端 pluginFsName），不是展示名
  picked: z.array(z.string().trim().min(1).max(255)).max(500),
})

/** 待选图 = kind='preview' 的 order_files；fileName 与桌面/插件用同一套规则 */
async function previewFilesOfOrder(orderId: string) {
  const rows = await query<PreviewFileRow>(
    `SELECT id, kind, name, fs_name, url, created_at FROM order_files
     WHERE order_id = ? AND kind = 'preview' ORDER BY created_at ASC, id ASC`,
    [orderId],
  )
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    name: row.name ?? '',
    fileName: pluginFsName(row),
    url: row.url ?? '',
    createdAt: row.created_at,
  }))
}

function serializeSelections(rows: SelectionRow[]) {
  return rows.map((row) => ({
    fileName: row.file_name,
    picked: row.picked === 1,
    createdAt: row.created_at,
  }))
}

async function selectionsOfOrder(orderId: string) {
  const rows = await query<SelectionRow>(
    'SELECT file_name, picked, created_at FROM order_selections WHERE order_id = ? ORDER BY created_at ASC, file_name ASC',
    [orderId],
  )
  return serializeSelections(rows)
}

// ------------------------------------------------------------
// GET /api/orders/:id/selections —— 小程序选图页数据
// ------------------------------------------------------------
ordersRouter.get(
  '/:id/selections',
  requireAuth,
  h(async (req, res) => {
    const id = req.params.id as string
    const order = await loadOrder(id)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    if (order.user_id !== req.user!.id && !isMerchant(req.user!.role)) {
      throw ApiError.forbidden('只能查看自己的订单', 'NOT_ORDER_OWNER')
    }
    const [files, selections] = await Promise.all([previewFilesOfOrder(id), selectionsOfOrder(id)])
    ok(res, { files, selections, order: { id: order.id, status: order.status } })
  }),
)

// ------------------------------------------------------------
// POST /api/orders/:id/select —— 提交选图（写 order_selections；
// 选中数 > 0 时同一事务里自动推进到 retouch_review，日志 select_submitted）
// ------------------------------------------------------------
ordersRouter.post(
  '/:id/select',
  requireAuth,
  requirePhoneBound,
  h(async (req, res) => {
    const id = req.params.id as string
    const body = selectSchema.parse(req.body ?? {})
    const order = await loadOrder(id)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    if (order.user_id !== req.user!.id) throw ApiError.forbidden('只能提交自己的订单选图', 'NOT_ORDER_OWNER')
    if (order.status !== 'selecting') {
      throw ApiError.conflict(
        order.status === 'retouch_review' ? '已经提交过选图，正在出试修' : '现在还不是选图阶段',
        'NOT_SELECTING',
      )
    }

    const picked = Array.from(new Set(body.picked))

    const result = await tx(async (conn) => {
      const rows = await txQuery<PreviewFileRow>(
        conn,
        `SELECT id, kind, name, fs_name, url, created_at FROM order_files
         WHERE order_id = ? AND kind = 'preview' ORDER BY created_at ASC, id ASC`,
        [id],
      )
      if (!rows.length) throw ApiError.conflict('工作室还没上传待选图', 'NO_PREVIEW_FILES')

      // 同一订单里两张图可能重名（比如都叫 DSC0001.JPG）：按 fileName 去重后
      // 一个名字只允许一行，否则商家端会多算张数。这里保留第一张。
      const available = new Set<string>()
      for (const row of rows) {
        const fileName = pluginFsName(row)
        if (fileName) available.add(fileName)
      }
      const unknown = picked.filter((fileName) => !available.has(fileName))
      if (unknown.length) {
        throw ApiError.badRequest(
          `有 ${unknown.length} 张图不在待选列表里，刷新页面后重选`,
          'BAD_SELECTION',
        )
      }

      const pickedSet = new Set(picked)
      for (const fileName of available) {
        await txQuery(
          conn,
          `INSERT INTO order_selections (id, order_id, file_name, picked) VALUES (?,?,?,?)
           ON DUPLICATE KEY UPDATE picked = VALUES(picked)`,
          [newId(), id, fileName, pickedSet.has(fileName) ? 1 : 0],
        )
      }

      // 换过一批 preview 图时清掉旧名字，避免商家端总张数越选越多
      const keep = Array.from(available)
      await txQuery(
        conn,
        `DELETE FROM order_selections WHERE order_id = ? AND file_name NOT IN (${keep.map(() => '?').join(',')})`,
        [id, ...keep],
      )

      // 2026-12-06 用户要求：客户点完「提交选片」就直接进试修待确认，
      // 不要再等商家点一次「通知」——中间停着的那段时间，商家会把试修图传成待选。
      // 条件更新兜住并发：商家刚好点了「关闭选图」时不要把状态抢回来。
      let advanced = false
      const nextStatus = selectSubmitNextStatus(order.status as OrderStatus, picked.length)
      if (nextStatus) {
        const [upd] = await conn.query('UPDATE orders SET status = ? WHERE id = ? AND status = ?', [
          nextStatus,
          id,
          'selecting',
        ])
        advanced = Number((upd as { affectedRows?: number }).affectedRows ?? 0) > 0
      }

      await txQuery(
        conn,
        'INSERT INTO order_logs (id, order_id, action, actor_id, payload) VALUES (?,?,?,?,?)',
        [
          newId(),
          id,
          'select_submitted',
          req.user!.id,
          JSON.stringify({ picked: picked.length, total: keep.length, advanced }),
        ],
      )
      return { picked: picked.length, total: keep.length, advanced, nextStatus }
    })

    const [files, selections] = await Promise.all([previewFilesOfOrder(id), selectionsOfOrder(id)])
    ok(res, {
      files,
      selections,
      submitted: result.picked,
      picked: result.picked,
      total: result.total,
      status: result.advanced && result.nextStatus ? result.nextStatus : order.status,
    })
  }),
)

