import { Router } from 'express'
import { z } from 'zod'
import type { PoolConnection } from 'mysql2/promise'
import { requireAdmin, requireAuth, requireMerchant } from '../auth'
import { config } from '../config'
import { exec, one, query, tx, txExec } from '../db'
import { ApiError, h, ok } from '../http'
import { newId, newOrderNo } from '../lib/id'
import { calcAmounts, subtotalOf } from '../lib/money'
import { loadDepositRule } from '../lib/paymentSettings'
import { assertOrderFinalizable, assertOrderSettled, assertStateChanged, noDeliveryFileError } from '../lib/orderGuards'
import { refundOrderCoupons } from '../lib/couponOrder'
import { mapOrder, mapPhoto, type OrderRow } from '../lib/mappers'
import { assertTransition, ORDER_STATUS_META, type OrderStatus } from '../lib/order-status'
import { assertBookable, countInWindow, overlapsRange } from '../lib/booking'
import { tenantId } from '../lib/tenant'
import { canUploadRetouchFrom, COPY_DONE_NEXT_STATUS } from '../lib/orderFlow'
import { PLAN_EQ_BODY, clampQty, STUDIO_PLAN_KIND } from '../lib/planEquipment'
import {
  buildPluginBundle,
  PLUGIN_MESSAGE_LIMIT,
  pluginBundleToRecords,
  pluginOrderListToRecords,
  parseOrderListQuery,
  toPluginLines,
  type PluginFileRowLike,
  type PluginMessageRowLike,
  type PluginPlanRowLike,
} from '../lib/plugin'
import { assertQuota } from '../lib/quota'
import { bookSlot, getMonthSchedule, listWindows, loadBusinessHours, releaseSlot, replaceWindows } from '../services/schedule'
import { addMinutes, isDate, isMonth, todayStr } from '../lib/time'
import { acceptedAtAfterPromiseChange, withDeadline, type Deadlines } from '../lib/deadline'
import { buildZip } from '../lib/zip'
import { keyFromUrl, buildKey, storage } from '../storage'
import { deliveryChoiceOf } from '../lib/deliveryTarget'
import { buildDeliveryZip } from '../lib/orderPackage'
import { clearWatermarkCache, defaultWatermarkCacheDir } from '../lib/watermarkCache'
import { assertOrderAccess, assertOwnOrder, assertPhotographerScope } from '../lib/ownership'
import { isAdminForce, isMobileMerchant, MOBILE_ONLY_MESSAGE } from '../lib/clientSource'
import { assertStoredFileUrl, fetchExportBuffer } from '../lib/net'
import { addReferences, listReferences, referenceBodySchema } from '../lib/references'
import { manualOrderValues } from '../lib/manualOrder'
import { sendOrderCreatedMail } from '../lib/mail'
import { signedDownloadUrlForStoredUrl, viewUrlForOrderFile } from '../lib/fileViews'
import { POLICY_KEYS, POLICY_LABELS, POLICY_LIMITS, toPolicyInt } from '../lib/policies'

export const adminRouter = Router()

adminRouter.use(requireAuth, requireMerchant)

const ORDER_FIELDS = `id, order_no, user_id, photographer, status, service_type, package_id, package_name,
  package_price, guest_count, total_amount, deposit_amount, balance_amount, discount_amount, paid_amount,
  scheduled_date, slot_start, slot_end, duration_min, buffer_min, location_type, location_detail, contact_name, contact_phone,
  contact_wechat, coupon_id, download_url, site_map_url, retouch_images, note,
  copy_folder, copied_at, started_at, shoot_ended_at, delivered_at, finalized_at, select_opened_at, select_closed_at, revision_count,
  select_deadline, deliver_deadline, promised_at, accepted_at, promise_change_at, created_at, updated_at`

async function loadOrder(id: string): Promise<OrderRow | null> {
  return one<OrderRow>(`SELECT ${ORDER_FIELDS} FROM orders WHERE id = ? AND tenant_id = ? LIMIT 1`, [id, tenantId()])
}

/** 状态 → 中文标签，给插件行协议用（插件端不自己维护一份状态表） */
function statusLabel(status: string): string {
  const meta = ORDER_STATUS_META[status as OrderStatus]
  return meta ? meta.label : status
}

async function log(orderId: string, action: string, actorId: string, payload?: unknown): Promise<void> {
  await exec('INSERT INTO order_logs (id, order_id, action, actor_id, payload) VALUES (?,?,?,?,?)', [
    newId(),
    orderId,
    action,
    actorId,
    payload ? JSON.stringify(payload) : null,
  ])
}

/** 事务内写日志（审计第 4/5 条）：和主操作同生共死，主操作失败时日志一起回滚 */
async function logTx(
  conn: PoolConnection,
  orderId: string,
  action: string,
  actorId: string,
  payload?: unknown,
): Promise<void> {
  await txExec(conn, 'INSERT INTO order_logs (id, order_id, action, actor_id, payload) VALUES (?,?,?,?,?)', [
    newId(),
    orderId,
    action,
    actorId,
    payload ? JSON.stringify(payload) : null,
  ])
}

/**
 * 订单归属校验统一放在 lib/ownership（含摄影师为空时也不放行）。
 * 老系统这条检查没有 —— 结果是夏七能看到并改青麟的订单。
 */

// ------------------------------------------------------------
// GET /api/admin/orders?date=&status=&filter=today|all|recent7&limit=
//   date  按拍摄日期精确过滤（后台日历用）
//   filter 相对视图（插件面板用）：today=今天、recent7=近 7 天（含今天）、all=全部
//   limit 条数，默认 300（旧行为）；filter 视图默认 40，上限 100
// ------------------------------------------------------------
adminRouter.get(
  '/orders',
  h(async (req, res) => {
    const { status } = req.query as { status?: string }
    const listQuery = parseOrderListQuery(req.query as Record<string, unknown>)
    const params: unknown[] = []
    const where: string[] = []
    if (listQuery.date) {
      where.push('scheduled_date = ?')
      params.push(listQuery.date)
    } else if (listQuery.filter === 'today') {
      // 由数据库按服务器时区算今天，避免插件/桌面端时区不一致
      where.push('scheduled_date = CURDATE()')
    } else if (listQuery.filter === 'recent7') {
      where.push('scheduled_date BETWEEN DATE_SUB(CURDATE(), INTERVAL 6 DAY) AND CURDATE()')
    }
    if (status) {
      where.push('status = ?')
      params.push(status)
    }
    if (req.user!.role === 'photographer' && req.user!.photographer) {
      where.push('photographer = ?')
      params.push(req.user!.photographer)
    }
    // 租户隔离：后台列表也只出本租户的单
    where.push('tenant_id = ?')
    params.push(tenantId())
    const sql =
      `SELECT ${ORDER_FIELDS} FROM orders` +
      (where.length ? ` WHERE ${where.join(' AND ')}` : '') +
      ' ORDER BY scheduled_date DESC, slot_start LIMIT ?'
    const rows = await query<OrderRow>(sql, [...params, listQuery.limit])
    const orders = rows.map(mapOrder)
    // 插件（Lua 里没有 JSON 库）走纯文本行协议；后台前端仍拿 JSON
    if (String(req.query.format ?? '') === 'lines') {
      res.type('text/plain; charset=utf-8').send(toPluginLines(pluginOrderListToRecords(orders, statusLabel)))
      return
    }
    // 交期状态是派生值：列表里直接带上，桌面/安卓不用各自算"今天超没超期"
    ok(res, orders.map((o) => withDeadline(o, todayStr())))
  }),
)

// ------------------------------------------------------------
// PATCH /api/admin/orders/:id { action, ...payload }
// ------------------------------------------------------------
const actionSchema = z.object({
  action: z.enum([
    'mark_shot',
    'start_shoot',
    'end_shoot',
    'copy_done',
    'open_select',
    'close_select',
    'upload_retouch',
    'confirm_offline_payment',
    'send_delivery',
    'reschedule',
    'cancel',
  ]),
  images: z.array(z.string()).max(30).optional(),
  downloadUrl: z.string().max(512).optional(),
  stage: z.enum(['deposit', 'balance']).optional(),
  date: z.string().optional(),
  slotStart: z.string().optional(),
  slotEnd: z.string().optional(),
  note: z.string().max(500).optional(),
  folder: z.string().max(255).optional(),
  /**
   * 补录开关：只对 mark_shot 生效，且必须 admin 角色。
   * 也可用 query `?force=1`；见 mark_shot 分支的接口注释。
   */
  force: z.boolean().optional(),
})

adminRouter.patch(
  '/orders/:id',
  h(async (req, res) => {
    const body = actionSchema.parse(req.body)
    const id = req.params.id as string
    const order = await loadOrder(id)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    assertOwnOrder(order, req.user!)
    const from = order.status as OrderStatus
    const actorId = req.user!.id

    // 到场打卡：不推进状态，只记到场时间（安卓端拿它算拍摄时长、通知客户）
    if (body.action === 'start_shoot') {
      if (from !== 'waiting_shoot') throw ApiError.conflict('只有「待拍摄」才能打卡到场', 'STAGE_LOCKED')
      if (order.started_at) throw ApiError.conflict('这一单已经打过卡了', 'ALREADY_STARTED')
      await exec('UPDATE orders SET started_at = NOW(3) WHERE id = ?', [id])
      await log(id, 'start_shoot', actorId)
    }

    // 结束拍摄（安卓端现场用）：只记结束时刻，不推进订单状态。
    // 拍摄时长 = shoot_ended_at - started_at（不含路程：路程在打卡前/收工后）。
    if (body.action === 'end_shoot') {
      // 没有打卡就没有拍摄起点，406/409 都别糊成 500 —— 给前端明确的 NOT_STARTED
      if (!order.started_at) throw ApiError.conflict('还没开始拍摄，不能结束', 'NOT_STARTED')
      if (order.shoot_ended_at) throw ApiError.conflict('这一单的拍摄已经结束过了', 'ALREADY_ENDED')
      if (from === 'delivered' || from === 'cancelled') {
        throw ApiError.conflict('订单已结束，不能再记拍摄', 'STAGE_LOCKED')
      }
      await exec('UPDATE orders SET shoot_ended_at = NOW(3) WHERE id = ?', [id])
      await log(id, 'end_shoot', actorId, { startedAt: order.started_at })
    }

    if (body.action === 'mark_shot') {
      /**
       * 拍摄完成 → 待拷贝，只允许现场拍摄的人在**手机端**确认（2026-12-06 用户要求）。
       *
       * 来源校验：
       *   - 放行：请求头 `X-Client: merchant-mobile`（商家端 request() 统一带）；
       *           或 UA 含 Android（兼容未升级的旧安卓包）。见 lib/clientSource.ts。
       *   - 拒绝：其他来源（桌面工作台、curl 直连）→ 403 `MOBILE_ONLY`
       *           「拍摄完成请在手机端确认」。
       *   - 补录：仅 admin 角色 + `?force=1`（或 body `force:true`）可绕过，
       *           用于补录历史单；普通摄影师不适用。
       *
       * 注意：安卓端必须保持可用 —— 商家端所有请求已带 X-Client 头。
       */
      const forced = isAdminForce(req.user!.role, body.force === true || req.query.force)
      if (!isMobileMerchant({ xClient: req.headers['x-client'], userAgent: req.headers['user-agent'] }) && !forced) {
        throw new ApiError(403, MOBILE_ONLY_MESSAGE, 'MOBILE_ONLY')
      }
      // 拍完了 → 胶片还在卡里，进入「待拷贝」
      assertTransition(from, 'copying', 'merchant')
      // 状态更新带原状态条件：两个后台同时点动作时只有一个能成功
      const shotUpd = await exec('UPDATE orders SET status = ? WHERE id = ? AND tenant_id = ? AND status = ?', [
        'copying',
        id,
        tenantId(),
        from,
      ])
      assertStateChanged(shotUpd.affectedRows)
      await log(id, 'mark_shot', actorId)
    }

    // 拷贝完成：绑定摄影电脑上的那个文件夹，并**直接打开客户选片**。
    // 2026-12-06 用户要求：不再要商家再点一次「开放选图」——中间停一步，
    // 客户和商家都以为可以传成品图了，最后把试修图传进了「待选」。
    if (body.action === 'copy_done') {
      if (from === 'copied' || from === 'selecting') {
        throw ApiError.conflict('这一单已经拷贝完成、选图入口也已打开', 'ALREADY_COPIED')
      }
      assertTransition(from, COPY_DONE_NEXT_STATUS, 'merchant')
      const folder = (body.folder ?? '').trim()
      if (!folder) throw ApiError.badRequest('请先填拷贝目录（摄影电脑上的路径）', 'NO_FOLDER')
      const copiedUpd = await exec(
        'UPDATE orders SET status = ?, copy_folder = ?, copied_at = NOW(3), select_opened_at = NOW(3) WHERE id = ? AND tenant_id = ? AND status = ?',
        [COPY_DONE_NEXT_STATUS, folder, id, tenantId(), from],
      )
      assertStateChanged(copiedUpd.affectedRows)
      await log(id, 'copy_done', actorId, { folder, autoOpenSelect: true })
    }

    // 开放选图：客户在小程序里看图、选图（带水印、禁止保存）
    if (body.action === 'open_select') {
      assertTransition(from, 'selecting', 'merchant')
      const openUpd = await exec(
        'UPDATE orders SET status = ?, select_opened_at = NOW(3) WHERE id = ? AND tenant_id = ? AND status = ?',
        ['selecting', id, tenantId(), from],
      )
      assertStateChanged(openUpd.affectedRows)
      await log(id, 'open_select', actorId)
    }

    // 关闭选图：回到「拷贝完成」，之后可以再开或直接传试修
    if (body.action === 'close_select') {
      assertTransition(from, 'copied', 'merchant')
      const closeUpd = await exec(
        'UPDATE orders SET status = ?, select_closed_at = NOW(3) WHERE id = ? AND tenant_id = ? AND status = ?',
        ['copied', id, tenantId(), from],
      )
      assertStateChanged(closeUpd.affectedRows)
      await log(id, 'close_select', actorId)
    }

    // 上传试修图 = 一次动作完成「传图 + 推进状态 + 通知客户」（2026-12-06 用户要求）。
    // 允许的前置状态：copied / selecting（跳过/还没选完）→ 推进 retouch_review；
    // retouch_review（客户选完片已自动进来）→ 补传/换图，幂等，不再要求商家点「通知」。
    if (body.action === 'upload_retouch') {
      if (!canUploadRetouchFrom(from)) {
        throw ApiError.conflict('现在不是可以上传试修图的阶段（先拷贝完成，或等客户选片）', 'STAGE_LOCKED')
      }
      const images = (body.images ?? []).map((u) => u.trim()).filter(Boolean)
      if (!images.length) throw ApiError.badRequest('请先上传试修图', 'NO_IMAGES')
      for (const url of images) assertStoredFileUrl(url)
      if (from !== 'retouch_review') assertTransition(from, 'retouch_review', 'merchant')
      const retouchUpd = await exec(
        'UPDATE orders SET status = ?, retouch_images = ? WHERE id = ? AND tenant_id = ? AND status = ?',
        ['retouch_review', JSON.stringify(images), id, tenantId(), from],
      )
      assertStateChanged(retouchUpd.affectedRows)
      await log(id, 'upload_retouch', actorId, { count: images.length, from })
    }

    if (body.action === 'confirm_offline_payment') {
      const stage = body.stage ?? (from === 'pending_deposit' ? 'deposit' : 'balance')
      if (stage === 'deposit') {
        assertTransition(from, 'waiting_shoot', 'merchant')
        await tx(async (conn) => {
          const depUpd = await txExec(
            conn,
            'UPDATE orders SET status = ?, paid_amount = paid_amount + deposit_amount WHERE id = ? AND tenant_id = ? AND status = ?',
            ['waiting_shoot', id, tenantId(), from],
          )
          assertStateChanged(depUpd.affectedRows)
          await conn.query(
            `INSERT INTO payments (id, order_id, stage, amount, provider, status, paid_at)
             VALUES (?,?,?,?,?,?,NOW())
             ON DUPLICATE KEY UPDATE provider = 'offline', status = 'paid', amount = VALUES(amount), paid_at = NOW()`,
            [newId(), id, 'deposit', order.deposit_amount, 'offline', 'paid'],
          )
        })
      } else {
        // 尾款线下收：钱到位后直接交付，不经过 pending_balance（客户可能没点确认收图）
        if (from !== 'pending_balance' && from !== 'retouch_review') {
          throw ApiError.conflict('当前状态不能收尾款', 'STAGE_CLOSED')
        }
        await tx(async (conn) => {
          // 交付时刻必须落 delivered_at：客户侧「已交付」时间、小程序刷新判断、SLA 统计都靠它。
          // 只写 status 不写 delivered_at，客户侧看起来就是"卡在待支付尾款/没有交付时间"。
          const balUpd = await txExec(
            conn,
            "UPDATE orders SET status = ?, paid_amount = total_amount, delivered_at = COALESCE(delivered_at, NOW(3)) WHERE id = ? AND tenant_id = ? AND status = ?",
            ['delivered', id, tenantId(), from],
          )
          assertStateChanged(balUpd.affectedRows)
          await conn.query(
            `INSERT INTO payments (id, order_id, stage, amount, provider, status, paid_at)
             VALUES (?,?,?,?,?,?,NOW())
             ON DUPLICATE KEY UPDATE provider = 'offline', status = 'paid', amount = VALUES(amount), paid_at = NOW()`,
            [newId(), id, 'balance', order.balance_amount, 'offline', 'paid'],
          )
        })
      }
      await log(id, 'confirm_offline_payment', actorId, { stage })
    }

    if (body.action === 'send_delivery') {
      if (!body.downloadUrl) throw ApiError.badRequest('请填写网盘链接', 'NO_DOWNLOAD_URL')
      if (from !== 'pending_balance' && from !== 'retouch_review') {
        throw ApiError.conflict('当前状态还不能交付', 'STAGE_CLOSED')
      }
      if (order.paid_amount < order.total_amount) {
        throw ApiError.conflict('还有尾款未收，请先「确认线下收款」或等客户在线支付', 'BALANCE_UNPAID')
      }
      const deliverUpd = await exec(
        'UPDATE orders SET status = ?, download_url = ?, delivered_at = COALESCE(delivered_at, NOW(3)) WHERE id = ? AND tenant_id = ? AND status = ?',
        ['delivered', body.downloadUrl, id, tenantId(), from],
      )
      assertStateChanged(deliverUpd.affectedRows)
      await log(id, 'send_delivery', actorId)
    }

    if (body.action === 'reschedule') {
      if (from === 'delivered' || from === 'cancelled') throw ApiError.conflict('终态订单不能改签', 'STAGE_CLOSED')
      if (!body.date || !body.slotStart || !body.slotEnd) {
        throw ApiError.badRequest('改签需要 date / slotStart / slotEnd', 'BAD_RESCHEDULE')
      }
      const newDate = body.date
      const newStart = body.slotStart
      const newEnd = body.slotEnd
      const hours = await loadBusinessHours()
      const durationMin = Number(order.duration_min ?? 0) > 0 ? Number(order.duration_min) : hours.defaultDurationMin
      const bufferMin =
        order.buffer_min === null || order.buffer_min === undefined ? hours.defaultBufferMin : Math.max(0, Number(order.buffer_min))
      await tx(async (conn) => {
        // 目标日期的休息日：先锁 schedule_days（没有行也不阻塞，按营业时间算）
        const [restRows] = (await conn.query(
          'SELECT status FROM schedule_days WHERE date = ? AND photographer = ? AND tenant_id = ? LIMIT 1 FOR UPDATE',
          [newDate, order.photographer, tenantId()],
        )) as unknown as [[{ status: string }] | []]
        if (restRows?.[0]?.status === 'rest') {
          throw ApiError.conflict('这天不接单（休息日），换一天吧', 'DAY_REST')
        }

        // 锁目标日期当天已占用的单（排除本单，同一天改时间时不和自己冲突）
        const [rows] = (await conn.query(
          `SELECT id, slot_start, slot_end, buffer_min FROM orders
            WHERE scheduled_date = ? AND photographer = ? AND status <> 'cancelled' AND id <> ? AND tenant_id = ?
            FOR UPDATE`,
          [newDate, order.photographer, id, tenantId()],
        )) as unknown as [Array<{ slot_start: string; slot_end: string; buffer_min: number | null }>]

        const booked = rows.map((row) => ({
          start: String(row.slot_start).slice(0, 5),
          end: addMinutes(String(row.slot_end).slice(0, 5), Math.max(0, Number(row.buffer_min ?? 0))),
        }))

        const [dayWindows] = (await conn.query(
          'SELECT start_time, end_time, capacity FROM schedule_windows WHERE date = ? AND photographer = ? AND tenant_id = ?',
          [newDate, order.photographer, tenantId()],
        )) as unknown as [Array<{ start_time: string; end_time: string; capacity: number | string }> | []]
        const windows = (dayWindows ?? []).map((w) => {
          const win = {
            start: String(w.start_time).slice(0, 5),
            end: String(w.end_time).slice(0, 5),
            capacity: Number(w.capacity),
          }
          return { ...win, used: countInWindow(booked, win) }
        })

        // 不再依赖 schedule_slots 里存在目标行：排期是动态生成的，
        // 改签只校验「营业时间 + 手排时段/容量 + 时长/缓冲 + 没被占用」。
        assertBookable({
          request: { start: newStart, end: newEnd, durationMin, bufferMin },
          hours,
          windows,
          booked,
        })

        // schedule_slots 只是兼容旧数据/统计的计数表：有旧行就减，目标行 upsert（没行也能建）
        await conn.query(
          'UPDATE schedule_slots SET booked = GREATEST(booked - 1, 0) WHERE date = ? AND photographer = ? AND start_time = ? AND tenant_id = ?',
          [order.scheduled_date, order.photographer, order.slot_start, tenantId()],
        )
        await conn.query(
          `INSERT INTO schedule_slots (id, date, photographer, start_time, end_time, capacity, booked, tenant_id)
           VALUES (?,?,?,?,?,1,1,?)
           ON DUPLICATE KEY UPDATE booked = booked + 1, end_time = VALUES(end_time)`,
          [newId(), newDate, order.photographer, newStart, newEnd, tenantId()],
        )
        await conn.query(
          'UPDATE orders SET scheduled_date = ?, slot_start = ?, slot_end = ? WHERE id = ? AND tenant_id = ?',
          [newDate, newStart, newEnd, id, tenantId()],
        )
      })
      // 目标日期是空的（动态时段没有行）时，这里不会失败；只有真的违反规则才抛上面的错误
      await log(id, 'reschedule', actorId, { date: newDate, slotStart: newStart })
    }

    if (body.action === 'cancel') {
      assertTransition(from, 'cancelled', 'merchant')
      await tx(async (conn) => {
        const cancelUpd = await txExec(
          conn,
          'UPDATE orders SET status = ? WHERE id = ? AND tenant_id = ? AND status = ?',
          ['cancelled', id, tenantId(), from],
        )
        assertStateChanged(cancelUpd.affectedRows)
        // 与客户取消走同一套退券逻辑：user_coupons 复原 + coupons.claimed 回退
        await refundOrderCoupons(conn, id)
        // 释放排期也在事务内，避免「订单没取消、档期却放出去了」
        await releaseSlot(order.scheduled_date, order.photographer, order.slot_start, conn)
      })
      await log(id, 'cancel', actorId, body.note ? { note: body.note } : undefined)
    }

    const updated = await loadOrder(id)
    ok(res, mapOrder(updated!))
  }),
)

// ------------------------------------------------------------
// PATCH /api/admin/orders/:id/promise —— 商家确认交期 / 改期
//
// body { selectDeadline?, deliverDeadline? }（YYYY-MM-DD，可只改一个）
// 写两列 + promised_at=NOW(3)。若此前客户已确认（accepted_at 有值）且日期真的变了，
// 把 accepted_at 清空 —— 客户要重新确认，这是"双向确认"的核心规则。
// 日志 promise_changed 带旧/新日期，方便回溯"当初说好的是哪天"。
// ------------------------------------------------------------
const promiseSchema = z.object({
  selectDeadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD').optional(),
  deliverDeadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD').optional(),
})

adminRouter.patch(
  '/orders/:id/promise',
  h(async (req, res) => {
    const body = promiseSchema.parse(req.body ?? {})
    if (body.selectDeadline === undefined && body.deliverDeadline === undefined) {
      throw ApiError.badRequest('没有要确认的交期日期', 'EMPTY_PATCH')
    }
    if (body.selectDeadline !== undefined && !isDate(body.selectDeadline)) {
      throw ApiError.badRequest('选图截止日期不合法', 'BAD_DATE')
    }
    if (body.deliverDeadline !== undefined && !isDate(body.deliverDeadline)) {
      throw ApiError.badRequest('交付截止日期不合法', 'BAD_DATE')
    }

    const id = req.params.id as string
    const order = await loadOrder(id)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    assertOwnOrder(order, req.user!)

    const prev: Deadlines = {
      selectDeadline: order.select_deadline ?? null,
      deliverDeadline: order.deliver_deadline ?? null,
    }
    const next: Deadlines = {
      selectDeadline: body.selectDeadline ?? prev.selectDeadline,
      deliverDeadline: body.deliverDeadline ?? prev.deliverDeadline,
    }
    if (next.selectDeadline && next.deliverDeadline && next.deliverDeadline < next.selectDeadline) {
      throw ApiError.badRequest('交付截止不能早于选图截止', 'BAD_DEADLINE_ORDER')
    }

    // 日期没变 → 保留客户确认；变了 → 置 null（客户重新确认）
    const acceptedAt = acceptedAtAfterPromiseChange(prev, next, order.accepted_at)
    await tx(async (conn) => {
      await conn.query(
        `UPDATE orders SET select_deadline = ?, deliver_deadline = ?, promised_at = NOW(3),
           accepted_at = ?, promise_change_at = NULL WHERE id = ?`,
        [next.selectDeadline, next.deliverDeadline, acceptedAt, id],
      )
      await conn.query('INSERT INTO order_logs (id, order_id, action, actor_id, payload) VALUES (?,?,?,?,?)', [
        newId(),
        id,
        'promise_changed',
        req.user!.id,
        JSON.stringify({
          from: prev,
          to: next,
          acceptedCleared: Boolean(order.accepted_at) && acceptedAt === null,
        }),
      ])
    })

    const updated = await loadOrder(id)
    ok(res, withDeadline(mapOrder(updated!)))
  }),
)

// ------------------------------------------------------------
// GET /api/admin/schedules?month=&photographer=
// ------------------------------------------------------------
adminRouter.get(
  '/schedules',
  h(async (req, res) => {
    const month = String(req.query.month ?? '').trim()
    const photographer = String(req.query.photographer ?? req.user!.photographer ?? 'qinglin').trim()
    if (!isMonth(month)) throw ApiError.badRequest('month 需为 YYYY-MM', 'BAD_MONTH')
    const days = await getMonthSchedule(month, photographer)
    ok(res, days)
  }),
)

// ------------------------------------------------------------
// GET / POST / DELETE /api/admin/photos
// ------------------------------------------------------------
adminRouter.get(
  '/photos',
  h(async (_req, res) => {
    const rows = await query<Parameters<typeof mapPhoto>[0]>(
      'SELECT id, url, title, category, brand_id, featured, hero, ratio FROM photos ORDER BY sort, id',
    )
    ok(res, rows.map(mapPhoto))
  }),
)

adminRouter.post(
  '/photos',
  h(async (req, res) => {
    const input = z
      .object({
        url: z.string().min(1).max(512),
        title: z.string().max(64).default(''),
        category: z.string().max(32).default(''),
        brandId: z.string().max(40).optional(),
        ratio: z.number().min(0.2).max(3).optional(),
      })
      .parse(req.body)
    await assertQuota('photos')
    const id = `ph-${Date.now().toString(36)}`
    await exec('INSERT INTO photos (id, url, title, category, brand_id, ratio, sort) VALUES (?,?,?,?,?,?,?)', [
      id,
      input.url,
      input.title,
      input.category,
      input.brandId ?? null,
      input.ratio ?? null,
      999,
    ])
    const row = await one<Parameters<typeof mapPhoto>[0]>(
      'SELECT id, url, title, category, brand_id, featured, hero, ratio FROM photos WHERE id = ?',
      [id],
    )
    ok(res, mapPhoto(row!))
  }),
)

adminRouter.delete(
  '/photos/:id',
  h(async (req, res) => {
    const id = req.params.id as string
    const row = await one<{ id: string; url: string }>(
      'SELECT id, url FROM photos WHERE id = ? LIMIT 1',
      [id],
    )
    if (!row) throw ApiError.notFound('客片不存在', 'PHOTO_NOT_FOUND')
    await exec('DELETE FROM photos WHERE id = ?', [id])
    // 顺手删桶里的对象；删文件失败不能让接口失败（记录已经没了，留个孤儿文件比报错好）
    const key = keyFromUrl(row.url)
    if (key) await storage().remove(key).catch(() => undefined)
    ok(res, { ok: true })
  }),
)

// ------------------------------------------------------------
// GET / PUT /api/admin/settings
//
// 这里只放"改了会影响全店、且运营自己会改"的配置：
// 营业时间、定金比例、预约须知文案。商品价格在商品表里，不走这里。
// 摄影师不能改（requireAdmin），他能改的只有自己的请假与不可约时段。
// ------------------------------------------------------------
const SETTING_KEYS = ['businessHours', 'payment', 'policies'] as const

adminRouter.get(
  '/settings',
  h(async (_req, res) => {
    const rows = await query<{ k: string; v: unknown }>(
      `SELECT k, v FROM settings WHERE k IN (${SETTING_KEYS.map(() => '?').join(',')})`,
      SETTING_KEYS as unknown as string[],
    )
    const map = new Map(rows.map((r) => [r.k, r.v]))
    ok(res, {
      businessHours: map.get('businessHours') ?? null,
      payment: map.get('payment') ?? null,
      policies: map.get('policies') ?? null,
    })
  }),
)

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

adminRouter.put(
  '/settings',
  h(async (req, res) => {
    const body = z
      .object({
        businessHours: z
          .object({
            opensAt: z.string().regex(HHMM, '开始时间格式应为 HH:mm'),
            closesAt: z.string().regex(HHMM, '结束时间格式应为 HH:mm'),
            defaultDurationMin: z.number().int().min(10).max(600),
            defaultBufferMin: z.number().int().min(0).max(240),
            minSellableMin: z.number().int().min(10).max(600),
            closedWeekdays: z.array(z.number().int().min(0).max(6)).max(7),
          })
          .partial()
          .optional(),
        payment: z
          .object({
            depositRate: z.number().min(0).max(1),
            minDepositCents: z.number().int().min(0).max(10_000_00),
            onlineEnabled: z.boolean(),
          })
          .partial()
          .optional(),
        policies: z.record(z.string().max(32), z.string().max(4000)).optional(),
      })
      .parse(req.body)

    // 「客户约定」里的规则客户开拍前锁地点、交付后取件保存期、交期默认天数 —— 按用户要求摄影本人也能改，
    // 所以这里放开摄影师：只要一次请求只动这两个 policies 键，就允许；其它整店设置仍只给店长。
    if (req.user?.role !== 'admin') {
      const policyKeys = Object.keys(body.policies ?? {})
      const onlyClientTerms =
        body.businessHours === undefined &&
        body.payment === undefined &&
        policyKeys.length > 0 &&
        policyKeys.every((k) => (POLICY_KEYS as readonly string[]).includes(k))
      if (!onlyClientTerms) {
        throw ApiError.forbidden('只有店长能改这项设置；摄影可以改「客户约定」', 'NOT_ADMIN')
      }
    }

    // 两条规则的写入校验：只收整数，越界报 BAD_POLICY（前端也会拦，这里是最后一道）
    for (const key of POLICY_KEYS) {
      const raw = body.policies?.[key]
      if (raw === undefined) continue
      const n = toPolicyInt(raw)
      const { min, max } = POLICY_LIMITS[key]
      if (n === null || n < min || n > max) {
        throw ApiError.badRequest(`${POLICY_LABELS[key]}需为 ${min}–${max} 的整数（天）`, 'BAD_POLICY')
      }
    }

    // 收盘时间必须晚于开门时间，否则排期会算出负数时段
    if (body.businessHours?.opensAt && body.businessHours.closesAt && body.businessHours.closesAt <= body.businessHours.opensAt) {
      throw ApiError.badRequest('打烊时间要晚于开门时间', 'BAD_HOURS')
    }

    const patch: Array<[string, unknown]> = []
    // 半更新：只传了一部分字段时，跟库里已有的合并，避免"改定金把营业时间清空"
    for (const key of ['businessHours', 'payment'] as const) {
      const part = body[key]
      if (!part) continue
      const cur = await one<{ v: unknown }>('SELECT v FROM settings WHERE k = ? LIMIT 1', [key])
      const prev = cur && cur.v && typeof cur.v === 'object' ? (cur.v as Record<string, unknown>) : {}
      patch.push([key, { ...prev, ...part }])
    }
    if (body.policies) {
      // 合并而不是覆盖：只改一条须知不该把别的 key 删掉
      const row = await one<{ v: unknown }>('SELECT v FROM settings WHERE k = ? LIMIT 1', ['policies'])
      const prev = row && row.v && typeof row.v === 'object' ? (row.v as Record<string, string>) : {}
      patch.push(['policies', { ...prev, ...body.policies }])
    }
    if (patch.length === 0) throw ApiError.badRequest('没有要保存的内容', 'EMPTY_PATCH')

    for (const [k, v] of patch) {
      await exec('INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [
        k,
        JSON.stringify(v),
      ])
    }

    const rows = await query<{ k: string; v: unknown }>(
      `SELECT k, v FROM settings WHERE k IN (${SETTING_KEYS.map(() => '?').join(',')})`,
      SETTING_KEYS as unknown as string[],
    )
    const map = new Map(rows.map((r) => [r.k, r.v]))
    ok(res, {
      businessHours: map.get('businessHours') ?? null,
      payment: map.get('payment') ?? null,
      policies: map.get('policies') ?? null,
    })
  }),
)

/* ---------------------------------------------------------------------------
 * 排期日开关：请假 / 不可约
 *
 * 只允许 admin 改（摄影师本人也在 admin 之外，等角色细化后再放开）。
 * 关键防护：当天还有没结束的订单时，默认不允许直接关掉档期 ——
 * 那是客户已经付过定金的档期，关掉等于单方面违约，必须先改签或取消。
 * ------------------------------------------------------------------------- */

const SCHEDULE_DAY_BODY = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  photographer: z.enum(['qinglin', 'xiaqi']),
  status: z.enum(['open', 'rest']),
  note: z.string().max(128).nullable().optional(),
  mode: z.enum(['zhengpian', 'changzhao']).nullable().optional(),
  force: z.boolean().default(false),
})

adminRouter.put(
  '/schedule-day',
  requireAdmin,
  h(async (req, res) => {
    const b = SCHEDULE_DAY_BODY.parse(req.body)

    if (b.status === 'rest' && !b.force) {
      const busy = await one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM orders
          WHERE scheduled_date = ? AND photographer = ? AND status NOT IN ('delivered', 'cancelled') AND tenant_id = ?`,
        [b.date, b.photographer, tenantId()],
      )
      const n = Number(busy?.n ?? 0)
      if (n > 0) {
        throw ApiError.conflict(
          `这天还有 ${n} 张没结束的订单，先把它们改签或取消再关档期`,
          'DAY_HAS_ACTIVE_ORDERS',
        )
      }
    }

    await exec(
      `INSERT INTO schedule_days (id, date, photographer, status, note, mode, tenant_id)
       VALUES (?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE status = VALUES(status),
                               note = VALUES(note),
                               mode = COALESCE(VALUES(mode), mode)`,
      [newId(), b.date, b.photographer, b.status, b.note ?? null, b.mode ?? null, tenantId()],
    )

    ok(res, { ok: true, date: b.date, photographer: b.photographer, status: b.status })
  }),
)

/* ---------------------------------------------------------------------------
 * 日型切换：正片日 / 场照日 / 未指定
 *
 * 一天要么只能约正片类套系（zhengpian），要么只能约场照类（changzhao），
 * 要么未指定（kind=null，两种都能约，保持旧行为）。
 * 权限：店长可改所有人的；摄影师只能改自己的（跟订单的 assertOwnOrder 一个口径）。
 * ------------------------------------------------------------------------- */

const DAY_KIND_BODY = z.object({
  photographer: z.enum(['qinglin', 'xiaqi']),
  /** 日型；不传 = 这次只改地点，不动日型（安卓端「场照日地点」单独保存用） */
  kind: z.enum(['zhengpian', 'changzhao']).nullable().optional(),
  /** 2026-12-06：场照日地点（漫展场馆等）。传 null 清空，不传不动。 */
  location: z.string().trim().max(128).nullable().optional(),
})

adminRouter.patch(
  '/schedule-days/:date',
  h(async (req, res) => {
    const date = String(req.params.date ?? '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw ApiError.badRequest('date 需为 YYYY-MM-DD', 'BAD_DATE')
    const b = DAY_KIND_BODY.parse(req.body)
    const actor = req.user!
    if (actor.role !== 'admin' && actor.photographer !== b.photographer) {
      throw ApiError.forbidden('只能改自己的排期', 'NOT_YOUR_SCHEDULE')
    }
    if (b.kind === undefined && b.location === undefined) {
      throw ApiError.badRequest('kind 或 location 至少传一个', 'NOTHING_TO_UPDATE')
    }

    // UPSERT：当天还没有行就建一条（status 默认 open），已有行只改传进来的列。
    // kind 传 null 是合法值（未指定），所以不能写 COALESCE；location 也一样。
    const cols = ['id', 'date', 'photographer', 'status', 'tenant_id']
    const vals: unknown[] = [newId(), date, b.photographer, 'open', tenantId()]
    const updates: string[] = []
    if (b.kind !== undefined) {
      cols.push('kind')
      vals.push(b.kind)
      updates.push('kind = VALUES(kind)')
    }
    if (b.location !== undefined) {
      cols.push('location')
      vals.push(b.location || null)
      updates.push('location = VALUES(location)')
    }
    await exec(
      `INSERT INTO schedule_days (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(',')})
       ON DUPLICATE KEY UPDATE ${updates.join(', ')}`,
      vals,
    )

    ok(res, { ok: true, date, photographer: b.photographer, kind: b.kind ?? null, location: b.location ?? null })
  }),
)

/**
 * GET /api/admin/diag —— 自检
 *
 * 内网部署最容易出现的不是"代码错"，而是"库里的结构/配置跟代码对不上"
 * （少一次迁移、settings 缺 key、某个列名改过）。这些在 500 里看不出来，
 * 每次都要 SSH 上去敲 SQL。这里一次性把关键结构吐出来，打开后台点一下就能对。
 */
adminRouter.get(
  '/diag',
  h(async (_req, res) => {
    const tables = await query<{ name: string }>(
      'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME',
    )
    const columns = await query<{ tbl: string; col: string; typ: string }>(
      `SELECT TABLE_NAME AS tbl, COLUMN_NAME AS col, COLUMN_TYPE AS typ
         FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME IN ('schedule_days','orders','settings','coupons','photos','packages')
        ORDER BY TABLE_NAME, ORDINAL_POSITION`,
    )
    const settings = await query<{ k: string }>('SELECT k FROM settings ORDER BY k')
    const counts = await query<{ t: string; n: number }>(
      `SELECT 'orders' AS t, COUNT(*) AS n FROM orders
       UNION ALL SELECT 'schedule_days', COUNT(*) FROM schedule_days
       UNION ALL SELECT 'photos', COUNT(*) FROM photos
       UNION ALL SELECT 'coupons', COUNT(*) FROM coupons
       UNION ALL SELECT 'packages', COUNT(*) FROM packages`,
    )
    const missing = {
      // 006 加的列：没有它，PUT /api/admin/schedule-day 会 500
      scheduleNote: !columns.some((c) => c.tbl === 'schedule_days' && c.col === 'note'),
      // 004 加的列：没有它，排期算时长会退化
      orderDuration: !columns.some((c) => c.tbl === 'orders' && c.col === 'duration_min'),
      businessHours: !settings.some((s) => s.k === 'businessHours'),
    }
    ok(res, {
      now: new Date().toISOString(),
      tables: tables.map((t) => t.name),
      columnCount: columns.length,
      columns,
      settingsKeys: settings.map((s) => s.k),
      counts,
      missing,
    })
  }),
)

/**
 * POST /api/admin/orders —— 商家手工建单（电话单 / 到店单 / 补录）
 *
 * 场景：客户在微信上说定了、或者到店当面约，商家直接在排期页把这张单建出来，
 * 时段立刻被占住，客户在小程序里就约不进来了。字段与客户自助下单一致，
 * 只是多了一个"不用付定金也能先占档"的身份。
 */

/**
 * 订归属：显式 userId > 手机号命中已有账号 > 建占位账号。
 * 占位账号 is_placeholder=1，客户哪天用这个手机号登录，登录流程会把它转正并归集订单。
 */
async function resolveOrderOwner(input: {
  userId?: string
  phone?: string
  name?: string
  actorId: string
}): Promise<{ userId: string; created: boolean }> {
  if (input.userId) {
    const u = await one<{ id: string }>('SELECT id FROM users WHERE id = ? LIMIT 1', [input.userId])
    if (!u) throw ApiError.badRequest('指定的用户不存在', 'USER_NOT_FOUND')
    return { userId: u.id, created: false }
  }
  const phone = input.phone?.trim() || ''
  if (phone) {
    const u = await one<{ id: string }>(
      'SELECT id FROM users WHERE phone = ? ORDER BY is_placeholder ASC, created_at LIMIT 1',
      [phone],
    )
    if (u) return { userId: u.id, created: false }
  }
  // 新建占位客户 = 多一个客户。店铺套餐按客户数限流，这里必须挡住
  if (phone) await assertQuota('customers')

  const id = newId()
  const nickname = input.name?.trim() || (phone ? `客户${phone.slice(-4)}` : '到店客户')
  await exec(
    'INSERT INTO users (id, nickname, phone, role, is_placeholder, placeholder_note) VALUES (?,?,?,?,1,?)',
    [id, nickname, phone || null, 'customer', '补录占位'],
  )
  return { userId: id, created: true }
}

const MANUAL_BODY = z.object({
  photographer: z.enum(['qinglin', 'xiaqi']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date 需为 YYYY-MM-DD'),
  slotStart: z.string().regex(/^\d{2}:\d{2}$/, 'slotStart 需为 HH:mm'),
  /** 指定套系；不给就按 serviceType 取第一个上架的同类型套系 */
  packageId: z.string().trim().max(40).optional(),
  serviceType: z.enum(['zhengpian', 'changzhao']).default('zhengpian'),
  guestCount: z.number().int().min(1).max(30).default(1),
  contactName: z.string().trim().max(30).optional(),
  contactPhone: z.string().trim().max(20).optional(),
  locationType: z.enum(['outdoor', 'comic_con']).default('outdoor'),
  locationDetail: z.string().trim().max(120).optional(),
  note: z.string().trim().max(200).optional(),
  /** 补录：挂到哪个已有用户；不给就按手机号找，找不到建占位账号 */
  userId: z.string().trim().length(26).optional(),
  /** 补录：历史单可能一上来就是"已交付"，允许直接指定初始状态 */
  status: z
    .enum([
      'pending_deposit',
      'waiting_shoot',
      'copying',
      'copied',
      'selecting',
      'retouch_review',
      'pending_balance',
      'delivered',
    ])
    .default('pending_deposit'),
  /** 补录：已经收到的钱（分），如实填，别为了好看填满 */
  paidAmount: z.number().int().min(0).max(100_000_00).default(0),
})

adminRouter.post(
  '/orders',
  h(async (req, res) => {
    const input = MANUAL_BODY.parse(req.body ?? {})
    // 摄影师只能给自己建单（店长可代任意摄影师建）；以前这里能替另一位摄影师开单
    assertPhotographerScope(req.user!, input.photographer)

    const pkg = input.packageId
      ? await one<{ id: string; name: string; price: number; price_xiaqi: number | null; per_person: number; duration_min: number | null; buffer_min: number | null; service_type: string }>(
          `SELECT id, name, price, price_xiaqi, per_person, duration_min, buffer_min, service_type FROM packages WHERE id = ? AND active = 1 LIMIT 1`,
          [input.packageId],
        )
      : await one<{ id: string; name: string; price: number; price_xiaqi: number | null; per_person: number; duration_min: number | null; buffer_min: number | null; service_type: string }>(
          `SELECT id, name, price, price_xiaqi, per_person, duration_min, buffer_min, service_type FROM packages
            WHERE service_type = ? AND active = 1 ORDER BY sort, id LIMIT 1`,
          [input.serviceType],
        )
    if (input.packageId && !pkg) throw ApiError.badRequest('套系不存在或已下架', 'PACKAGE_NOT_FOUND')

    const serviceType = (pkg?.service_type as 'zhengpian' | 'changzhao' | undefined) ?? input.serviceType
    const durationMin = pkg?.duration_min ?? (serviceType === 'changzhao' ? 30 : 120)
    const bufferMin = pkg?.buffer_min ?? (serviceType === 'changzhao' ? 15 : 30)
    const slotEnd = addMinutes(input.slotStart, durationMin)

    const subtotal = pkg
      ? subtotalOf({ price: pkg.price, priceXiaqi: pkg.price_xiaqi, perPerson: pkg.per_person === 1 }, input.photographer, input.guestCount)
      : serviceType === 'changzhao' ? 12800 : 23800
    const amounts = calcAmounts(subtotal, 0, await loadDepositRule())

    // 订单归属：显式指定 > 按手机号命中已有账号 > 建占位账号（等客户登录后归集）
    const target = await resolveOrderOwner({
      userId: input.userId,
      phone: input.contactPhone,
      name: input.contactName,
      actorId: req.user!.id,
    })

    const orderId = newId()
    const orderNo = newOrderNo()

    await tx(async (conn) => {
      // 与客户下单共用一套占位逻辑：FOR UPDATE + 双边缓冲，撞了就 409
      await bookSlot(conn, {
        date: input.date,
        photographer: input.photographer,
        slotStart: input.slotStart,
        slotEnd,
        durationMin,
        bufferMin,
      })
      await conn.query(
        `INSERT INTO orders (
          id, order_no, user_id, photographer, status, service_type, package_id, package_name, package_price,
          guest_count, total_amount, deposit_amount, balance_amount, discount_amount, paid_amount,
          scheduled_date, slot_start, slot_end, duration_min, buffer_min, location_type, location_detail,
          contact_name, contact_phone, note, is_backfill, backfill_by
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          // user_id 必须是客户（resolveOrderOwner 的 target.userId）。
          // 生产事故：这里以前写 req.user!.id，补录单落到了商家账号名下，
          // 客户在小程序「我的订单」里永远看不到；27 列对 27 个占位符不报错。
          ...manualOrderValues({
            orderId,
            orderNo,
            userId: target.userId,
            photographer: input.photographer,
            // 补录历史单允许直接落在目标阶段（schema 里一直有这个字段，之前被写死忽略了）
            status: input.status,
            serviceType,
            packageId: pkg?.id ?? null,
            packageName: pkg?.name ?? (serviceType === 'changzhao' ? '场照' : '正片'),
            packagePrice: pkg?.price ?? subtotal,
            guestCount: input.guestCount,
            totalAmount: amounts.total,
            depositAmount: amounts.deposit,
            balanceAmount: amounts.balance,
            paidAmount: input.paidAmount,
            date: input.date,
            slotStart: input.slotStart,
            slotEnd,
            durationMin,
            bufferMin,
            locationType: input.locationType,
            locationDetail: input.locationDetail ?? '',
            contactName: input.contactName ?? '到店客户',
            contactPhone: input.contactPhone ?? '',
            note: input.note ?? (target.created ? '补录（占位账号）' : '商家手工建单'),
            backfill: target.created || Boolean(input.userId) ? 1 : 0,
            backfillBy: req.user!.id,
          }),
        ],
      )
      await conn.query('INSERT INTO order_logs (id, order_id, action, actor_id, payload) VALUES (?,?,?,?,?)', [
        newId(),
        orderId,
        'create',
        req.user!.id,
        JSON.stringify({
          by: 'admin',
          manual: true,
          total: amounts.total,
          owner: target.userId,
          placeholder: target.created,
          paidAmount: input.paidAmount,
          status: input.status,
        }),
      ])
    })

    const row = await one<OrderRow>(`SELECT ${ORDER_FIELDS} FROM orders WHERE id = ? AND tenant_id = ? LIMIT 1`, [
      orderId,
      tenantId(),
    ])
    // 后台（含补录）建单同样通知摄影师：异步，不阻塞保存；没配 SMTP 只落 mail_skipped
    void sendOrderCreatedMail(orderId).catch(() => undefined)
    ok(res, row ? mapOrder(row) : { id: orderId })
  }),
)

/**
 * 商家手排「这天能拍几场、几点到几点」。
 *
 * 排期页红圈那块（某天某摄影师）就是这个：增删几个时段、保存，小程序预约页立刻按它显示。
 * 有手排就以它为准；删光了就回落到"营业时间 + 套系时长"自动切分。
 */
adminRouter.get(
  '/windows',
  h(async (req, res) => {
    const date = String(req.query.date ?? '').trim()
    const photographer = String(req.query.photographer ?? req.user!.photographer ?? 'qinglin').trim()
    if (!isDate(date)) throw ApiError.badRequest('date 需为 YYYY-MM-DD', 'BAD_DATE')
    ok(res, { date, photographer, windows: await listWindows(date, photographer) })
  }),
)

const WINDOWS_BODY = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date 需为 YYYY-MM-DD'),
  photographer: z.enum(['qinglin', 'xiaqi']),
  windows: z
    .array(
      z.object({
        start: z.string().regex(/^\d{2}:\d{2}$/, 'start 需为 HH:mm'),
        end: z.string().regex(/^\d{2}:\d{2}$/, 'end 需为 HH:mm'),
        // capacity=0 是合法值：「这天排满、不接单」，客户看得到时段但约不上。
        // 商家端「一键当日已满」就是把当天所有时段写成 0（不是 rest，rest 客户看不到时段）。
        capacity: z.number().int().min(0).max(20).optional(),
      }),
    )
    .max(20),
})

adminRouter.put(
  '/windows',
  h(async (req, res) => {
    const input = WINDOWS_BODY.parse(req.body ?? {})
    // 以前任何人都能改任意摄影师的排期：摄影师只能动自己的（店长不限）
    assertPhotographerScope(req.user!, input.photographer)
    try {
      const windows = await replaceWindows(input.date, input.photographer, input.windows)
      ok(res, { date: input.date, photographer: input.photographer, windows })
    } catch (e) {
      const msg = (e as Error).message
      const map: Record<string, string> = {
        BAD_WINDOW_TIME: '时间格式要 HH:mm',
        BAD_WINDOW_RANGE: '结束时间要晚于开始时间',
        WINDOW_OVERLAP: '时段之间有重叠',
        OUT_OF_BUSINESS_HOURS: '时段超出了营业时间，先去「营业与规则」改营业时间',
      }
      if (map[msg]) throw ApiError.badRequest(map[msg], msg)
      throw e
    }
  }),
)

/* ---------------------------------------------------------------------------
 * 订单补录（把纸质单/微信聊天里的历史订单落进系统）
 * ------------------------------------------------------------------------- */

adminRouter.get(
  '/backfill/search',
  h(async (req, res) => {
    const q = String(req.query.q ?? '').trim()
    if (q.length < 2) throw ApiError.badRequest('至少输入 2 个字符（手机号后四位也行）', 'QUERY_TOO_SHORT')
    const like = `%${q}%`
    const rows = await query(
      `SELECT u.id, u.nickname, u.phone, u.username, u.is_placeholder,
              (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.tenant_id = ?) AS orderCount,
              (SELECT COALESCE(SUM(o.paid_amount), 0) FROM orders o WHERE o.user_id = u.id AND o.tenant_id = ?) AS paidSum
         FROM users u
        WHERE u.role = 'customer' AND u.tenant_id = ? AND (u.phone LIKE ? OR u.username LIKE ? OR u.nickname LIKE ?)
        ORDER BY u.is_placeholder ASC, orderCount DESC
        LIMIT 20`,
      [tenantId(), tenantId(), tenantId(), like, like, like],
    )
    ok(res, rows.map((r) => ({
      id: String(r.id),
      nickname: String(r.nickname ?? ''),
      phone: r.phone ? String(r.phone) : null,
      username: r.username ? String(r.username) : null,
      placeholder: Number(r.is_placeholder) === 1,
      orderCount: Number(r.orderCount ?? 0),
      paidSum: Number(r.paidSum ?? 0),
    })))
  }),
)

adminRouter.get(
  '/backfill/placeholders',
  h(async (_req, res) => {
    const rows = await query(
      `SELECT u.id, u.nickname, u.phone, u.placeholder_note, u.created_at,
              (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.tenant_id = ?) AS orderCount,
              (SELECT COALESCE(SUM(o.total_amount), 0) FROM orders o WHERE o.user_id = u.id AND o.tenant_id = ?) AS totalSum
         FROM users u
        WHERE u.is_placeholder = 1 AND u.tenant_id = ?
        ORDER BY u.created_at DESC
        LIMIT 50`,
      [tenantId(), tenantId(), tenantId()],
    )
    ok(res, rows.map((r) => ({
      id: String(r.id),
      nickname: String(r.nickname ?? ''),
      phone: r.phone ? String(r.phone) : null,
      note: r.placeholder_note ? String(r.placeholder_note) : null,
      createdAt: String(r.created_at ?? ''),
      orderCount: Number(r.orderCount ?? 0),
      totalSum: Number(r.totalSum ?? 0),
    })))
  }),
)

const MERGE_BODY = z.object({
  fromId: z.string().trim().length(26),
  toUserId: z.string().trim().length(26),
})

adminRouter.post(
  '/backfill/merge',
  requireAdmin,
  h(async (req, res) => {
    const { fromId, toUserId } = MERGE_BODY.parse(req.body ?? {})
    if (fromId === toUserId) throw ApiError.badRequest('两个账号相同，不用合并', 'SAME_USER')
    const from = await one<{ id: string; phone: string | null }>('SELECT id, phone FROM users WHERE id = ? LIMIT 1', [fromId])
    const to = await one<{ id: string; phone: string | null }>('SELECT id, phone FROM users WHERE id = ? LIMIT 1', [toUserId])
    if (!from) throw ApiError.notFound('来源账号不存在', 'USER_NOT_FOUND')
    if (!to) throw ApiError.notFound('目标账号不存在', 'USER_NOT_FOUND')
    let moved = 0
    await tx(async (conn) => {
      const [r] = await conn.query('UPDATE orders SET user_id = ? WHERE user_id = ?', [toUserId, fromId])
      moved = Number((r as { affectedRows?: number }).affectedRows ?? 0)
      await conn.query('UPDATE user_coupons SET user_id = ? WHERE user_id = ?', [toUserId, fromId]).catch(() => undefined)
      await conn.query('DELETE FROM users WHERE id = ? AND is_placeholder = 1', [fromId])
    })
    ok(res, { moved, toUserId })
  }),
)

/* ---------------------------------------------------------------------------
 * 订单详情：原图 / 交付 / 沟通过程
 * ------------------------------------------------------------------------- */

adminRouter.get(
  '/orders/:id/full',
  h(async (req, res) => {
    const order = await loadOrder(req.params.id as string)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    // 读详情用 404：不区分"不存在"与"不是你的"，避免探测订单号
    assertOrderAccess(req.user!, order)

    const [files, messages, plans, logs, customer, selections] = await Promise.all([
      query(
        'SELECT id, order_id, kind, name, fs_name, url, size, note, created_at FROM order_files WHERE order_id = ? ORDER BY kind, created_at',
        [order.id],
      ),
      query(
        'SELECT id, stage, sender, body, created_at FROM order_messages WHERE order_id = ? ORDER BY created_at',
        [order.id],
      ),
      query('SELECT id, kind, status, note, pdf_url, sent_at, approved_at, created_at FROM order_plans WHERE order_id = ?', [
        order.id,
      ]),
      query(
        'SELECT id, action, actor_id, payload, created_at FROM order_logs WHERE order_id = ? ORDER BY created_at DESC LIMIT 60',
        [order.id],
      ),
      one<{ nickname: string; phone: string | null }>('SELECT nickname, phone FROM users WHERE id = ? LIMIT 1', [
        order.user_id,
      ]),
      query(
        'SELECT id, file_name, picked, created_at FROM order_selections WHERE order_id = ? ORDER BY file_name',
        [order.id],
      ),
    ])
    // 文件清单里的原图地址不能直出（原图直链已关闭）：图片换水印版，PDF/zip 换签名地址
    const safeFiles = (files as Array<{ id: string; kind: string; url: string | null }>).map((f) => ({
      ...f,
      url: viewUrlForOrderFile(f),
    }))
    const equipment = await query(
      `SELECT e.id, e.plan_id, e.equipment_id, e.custom_label, e.role, e.qty, e.check_state, e.check_note, e.checked_at,
              COALESCE(q.name, e.custom_label) AS name, q.category, q.brand
         FROM plan_equipment e
         LEFT JOIN equipment q ON q.id = e.equipment_id
        WHERE e.plan_id IN (SELECT id FROM order_plans WHERE order_id = ?)
        ORDER BY e.sort, e.id`,
      [order.id],
    )
    ok(res, {
      order: withDeadline(mapOrder(order)),
      customer: { nickname: customer?.nickname ?? '', phone: customer?.phone ?? null },
      files: safeFiles,
      messages,
      plans,
      equipment,
      selections,
      logs,
    })
  }),
)

/* ---------------------------------------------------------------------------
 * GET /orders/:id/plugin —— LrC 插件「一次取完」的紧凑包
 *
 * 插件在 Lightroom 里只做 LrC 擅长的事（建收藏夹、打五星、打关键词），
 * 所以这里把一单需要的全部数据压成一次响应：
 *   订单头 + 最近 20 条客户意见 + 客户已选文件名 + 文件清单 {fsName,url,kind}。
 * ?format=lines 返回纯文本行协议（Lua 里没有 JSON 库），格式见 src/lib/plugin.ts。
 * ------------------------------------------------------------------------- */
adminRouter.get(
  '/orders/:id/plugin',
  h(async (req, res) => {
    const order = await loadOrder(req.params.id as string)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    assertOrderAccess(req.user!, order)
    const [files, messages, selections, plans] = await Promise.all([
      query('SELECT fs_name, name, url, kind FROM order_files WHERE order_id = ? ORDER BY kind, created_at', [order.id]),
      query(
        'SELECT stage, sender, body, created_at FROM order_messages WHERE order_id = ? ORDER BY created_at DESC LIMIT ?',
        [order.id, PLUGIN_MESSAGE_LIMIT],
      ),
      query('SELECT file_name FROM order_selections WHERE order_id = ? AND picked = 1 ORDER BY file_name', [order.id]),
      // 0.1.8：只读带出拍摄计划的文字要点，给 PS 面板右栏「拍摄计划」用
      query('SELECT kind, note FROM order_plans WHERE order_id = ?', [order.id]),
    ])
    const apiOrder = mapOrder(order)
    const bundle = buildPluginBundle({
      order: apiOrder,
      statusText: statusLabel(String(apiOrder.status)),
      customerName: String(apiOrder.contactName ?? ''),
      // 插件要下载原件：给 10 分钟签名地址（URL 里是能力凭证，不需要登录态）
      files: (files as Array<{ fs_name: string | null; name: string | null; url: string | null; kind: string | null }>).map(
        (f) => ({ ...f, url: signedDownloadUrlForStoredUrl(String(f.url ?? '')) }),
      ) as unknown as PluginFileRowLike[],
      // 老数据 / 手滑可能留下空文件名：buildPluginBundle 里统一过滤
      picked: selections.map((s) => String((s as { file_name?: unknown }).file_name ?? '')),
      // 查的是最近 20 条（DESC），给插件时按时间正序
      messages: (messages as unknown as PluginMessageRowLike[]).slice().reverse(),
      plans: plans as unknown as PluginPlanRowLike[],
    })
    if (String(req.query.format ?? '') === 'lines') {
      res.type('text/plain; charset=utf-8').send(toPluginLines(pluginBundleToRecords(bundle)))
      return
    }
    ok(res, bundle)
  }),
)

const FILE_BODY = z.object({
  kind: z.enum(['raw', 'retouch', 'final', 'preview', 'plan', 'other']),
  name: z.string().trim().min(1).max(160),
  // 上传时的原始文件名；老前端不传就回退 name
  fsName: z.string().trim().max(255).optional(),
  url: z.string().trim().min(1).max(800),
  size: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
  note: z.string().trim().max(200).optional(),
})

adminRouter.post(
  '/orders/:id/files',
  h(async (req, res) => {
    const order = await loadOrder(req.params.id as string)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    assertOwnOrder(order, req.user!)
    const b = FILE_BODY.parse(req.body ?? {})
    // 写入时就把 URL 限死在本服务 / 对象存储公开前缀，杜绝把内网地址存进订单
    assertStoredFileUrl(b.url)
    const id = newId()
    await exec(
      'INSERT INTO order_files (id, order_id, kind, name, fs_name, url, size, note, created_by) VALUES (?,?,?,?,?,?,?,?,?)',
      [id, order.id, b.kind, b.name, (b.fsName ?? b.name).slice(0, 255), b.url, b.size, b.note ?? null, req.user!.id],
    )
    // 传终稿不再无条件覆盖取件链接：只在「这一单还没有交付链接」时兜底写一个，
    // 真正的取件方式由完单弹窗决定（见 /finalize）。否则商家会被一个"自己生成"的链接顶掉。
    if (b.kind === 'final' && !order.download_url) {
      await exec('UPDATE orders SET download_url = ? WHERE id = ?', [b.url, order.id])
    }
    await log(order.id, 'file_add', req.user!.id, { kind: b.kind, name: b.name })
    ok(res, { id })
  }),
)

adminRouter.delete(
  '/orders/:id/files/:fileId',
  h(async (req, res) => {
    const order = await loadOrder(req.params.id as string)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    assertOwnOrder(order, req.user!)
    const row = await one<{ id: string; url: string; kind: string }>(
      'SELECT id, url, kind FROM order_files WHERE id = ? AND order_id = ? LIMIT 1',
      [req.params.fileId as string, order.id],
    )
    if (!row) throw ApiError.notFound('文件不存在', 'FILE_NOT_FOUND')
    // 审计第 4 条：删记录 / 清交付链接 / 写日志放同一事务，避免"记录删了日志没写"。
    // 缓存与对象存储属于外部副作用，放提交之后。
    const purge = String(req.query.purge ?? '') === '1'
    const key = keyFromUrl(row.url)
    await tx(async (conn) => {
      await txExec(conn, 'DELETE FROM order_files WHERE id = ?', [row.id])
      // 默认只删记录、保留底层文件：同一个对象可能被别的订单/参考资料/插件引用，
      // 历史上就因为复用了 URL 而误删过用户的真图（2026-12-06）。
      // 真要清盘时显式带 ?purge=1。
      // bug3：删掉的正是当前交付链接（orders.download_url）指向的文件时，必须把链接一起清掉。
      // 真机：商家先传 final 生成 download_url，再删掉该文件，url 残留 → 客户选图阶段就看到取件链接。
      if (order.download_url && order.download_url === row.url) {
        await txExec(conn, 'UPDATE orders SET download_url = NULL WHERE id = ?', [order.id])
        await logTx(conn, order.id, 'download_url_cleared', req.user!.id, { url: row.url })
      }
      await logTx(conn, order.id, 'file_remove', req.user!.id, { name: row.url })
    })
    // 提交后清外部副作用：① 显式 ?purge=1 才清对象存储；② 水印磁盘缓存一律清
    // （否则删记录后旧 watermarked URL 还能命中缓存继续出图）。
    if (purge && key) await storage().remove(key).catch(() => undefined)
    clearWatermarkCache(defaultWatermarkCacheDir(config.upload.dir, config.upload.cacheSubdir), row.id)
    ok(res, { ok: true })
  }),
)

const MESSAGE_BODY = z.object({
  stage: z.enum(['brief', 'prepare', 'shoot', 'retouch', 'deliver', 'after']).default('retouch'),
  sender: z.enum(['customer', 'studio']).default('studio'),
  body: z.string().trim().min(1).max(2000),
})

adminRouter.post(
  '/orders/:id/messages',
  h(async (req, res) => {
    const order = await loadOrder(req.params.id as string)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    assertOwnOrder(order, req.user!)
    const b = MESSAGE_BODY.parse(req.body ?? {})
    const id = newId()
    await exec('INSERT INTO order_messages (id, order_id, stage, sender, body, created_by) VALUES (?,?,?,?,?,?)', [
      id,
      order.id,
      b.stage,
      b.sender,
      b.body,
      req.user!.id,
    ])
    ok(res, { id })
  }),
)

// ------------------------------------------------------------
// 参考资料（bug5，商家侧）：商家上传自己想拍的参考图 + 一句想法
//   POST /api/admin/orders/:id/references
// 和客户侧 /api/orders/:id/references 写同一份数据（order_files kind='reference'
// + order_messages stage='brief'），读取也走客户侧那个 GET（双方读同一份）。
// ------------------------------------------------------------
adminRouter.post(
  '/orders/:id/references',
  h(async (req, res) => {
    const order = await loadOrder(req.params.id as string)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    assertOwnOrder(order, req.user!)
    const body = referenceBodySchema.parse(req.body ?? {})
    const written = await addReferences(order.id, req.user!, body)
    ok(res, { ...(await listReferences(order.id)), fileIds: written.fileIds, noteId: written.noteId })
  }),
)

/**
 * 完单：必须显式选交付方式——「用已上传的终稿做取件包」或「填外部网盘链接」。
 *
 * 背景（真机 2026-12-06）：以前 final 上传就自动写 download_url，完单时商家没机会选，
 * 客户拿到的链接来源不明。现在由完单请求决定，缺了直接 400（NO_DELIVERY_TARGET）。
 * 选终稿时：单个文件直接用它的地址，多个文件服务端打成 zip 落对象存储后给链接。
 * 完单后状态进 delivered，同时记下交付时间与完单时间（两个时间不一样，别混）。
 */
adminRouter.post(
  '/orders/:id/finalize',
  h(async (req, res) => {
    const order = await loadOrder(req.params.id as string)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    assertOwnOrder(order, req.user!)

    // 完单三道业务闸门（顺序固定：状态 → 收款 → 交付物）：
    //   1. 只有待付尾款 / 试修确认能完单；已取消、待拍摄等一律拒；
    //   2. paid_amount 必须 ≥ 应收（total 已扣优惠）；
    //   3. 必须有终稿文件或外部链接（下面按交付方式逐个校验）。
    assertOrderFinalizable(order.status)
    assertOrderSettled(order.paid_amount, order.total_amount)

    const choice = deliveryChoiceOf(req.body ?? {})
    let downloadUrl: string
    let deliveredBy: 'external' | 'single' | 'package'
    // 取件包记录在事务里写（见下），这里先只记下 id/大小
    let packageFile: { id: string; size: number } | null = null
    if (choice.kind === 'external') {
      downloadUrl = choice.url
      deliveredBy = 'external'
    } else {
      const files = await query<{ id: string; name: string; url: string }>(
        "SELECT id, name, url FROM order_files WHERE order_id = ? AND kind = 'final' AND (note IS NULL OR note <> 'delivery-package')",
        [order.id],
      )
      const wanted = files.filter((f) => choice.ids.includes(f.id))
      // 终稿为空（文件没传/被删/没勾选）不能完单：空取件包等于没交付
      if (wanted.length === 0) throw noDeliveryFileError()
      if (wanted.length !== choice.ids.length) {
        throw ApiError.badRequest('选中的终稿里有已经不存在的文件，刷新后重选', 'DELIVERY_FILE_NOT_FOUND')
      }
      if (wanted.length === 1) {
        downloadUrl = wanted[0].url
        deliveredBy = 'single'
      } else {
        const pkg = await buildDeliveryZip(order.order_no, wanted, [
          `客户：${order.contact_name} ${order.contact_phone}`,
          `套系：${order.package_name}`,
          `拍摄：${String(order.scheduled_date).slice(0, 10)} ${order.slot_start}-${order.slot_end}`,
        ])
        const key = buildKey('delivery', 'zip')
        await storage().put({ key, body: pkg.zip, contentType: 'application/zip' })
        downloadUrl = await storage().url(key)
        // 记一行 order_files（note 打标记），商家在文件列表里也能看见取件包；
        // 以后再打包时按 note 排除，避免把旧取件包又包进去。
        // 记录本身在下面的事务里 INSERT：完单失败要连这行一起回滚。
        packageFile = { id: newId(), size: pkg.zip.length }
        deliveredBy = 'package'
      }
    }

    // 审计第 5 条：完单是复合写操作（状态 CAS + 取件包记录 + 完单清理 + 日志），
    // 全部放同一事务：任一步失败整体回滚，不会留下"已交付但没有日志/没有清理"的不一致。
    await tx(async (conn) => {
      if (packageFile) {
        await txExec(
          conn,
          'INSERT INTO order_files (id, order_id, kind, name, fs_name, url, size, note, created_by) VALUES (?,?,?,?,?,?,?,?,?)',
          [
            packageFile.id,
            order.id,
            'final',
            `${order.order_no}-取件包.zip`,
            `${order.order_no}-取件包.zip`,
            downloadUrl,
            packageFile.size,
            'delivery-package',
            req.user!.id,
          ],
        )
      }

      // 完单也是状态推进：带原状态条件，防止商家两个页面同时点、或客户刚好取消后覆盖状态
      const finalized = await txExec(
        conn,
        "UPDATE orders SET status = 'delivered', download_url = ?, delivered_at = COALESCE(delivered_at, NOW(3)), finalized_at = NOW(3) WHERE id = ? AND tenant_id = ? AND status = ?",
        [downloadUrl, order.id, tenantId(), order.status],
      )
      assertStateChanged(finalized.affectedRows)

      // 完单即清理过程沟通：按约定，服务器上只留「交付地址 + 交付文件」，
      // 聊天内容与计划备注全部删除（客户手机上仍能看到历史，那是本地的）。
      const purged = await txExec(conn, 'DELETE FROM order_messages WHERE order_id = ?', [order.id])
      await txExec(conn, 'UPDATE order_plans SET note = NULL WHERE order_id = ?', [order.id])

      await logTx(conn, order.id, 'finalize', req.user!.id, {
        prevStatus: order.status,
        deliveredBy,
        purgedMessages: purged.affectedRows ?? 0,
      })
    })
    const row = await loadOrder(order.id)
    ok(res, row ? mapOrder(row) : { id: order.id })
  }),
)

/**
 * 导出打包：把这一单的所有文件 + 一份说明打进 zip。
 *
 * 不压缩（jpg/pdf 本来已压缩），只为"客户要一份完整的东西"时能一次拿走。
 * 文件走 storage 的公开地址取回，本地盘和对象存储都通。
 */
adminRouter.get(
  '/orders/:id/export',
  h(async (req, res) => {
    const order = await loadOrder(req.params.id as string)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    assertOrderAccess(req.user!, order)

    const files = await query<{ kind: string; name: string; url: string; size: number; created_at: string }>(
      'SELECT kind, name, url, size, created_at FROM order_files WHERE order_id = ? ORDER BY kind, created_at',
      [order.id],
    )
    const messages = await query<{ stage: string; sender: string; body: string; created_at: string }>(
      'SELECT stage, sender, body, created_at FROM order_messages WHERE order_id = ? ORDER BY created_at',
      [order.id],
    )
    const plans = await query<{ kind: string; status: string; pdf_url: string | null; note: string | null }>(
      'SELECT kind, status, pdf_url, note FROM order_plans WHERE order_id = ?',
      [order.id],
    )

    const dirOf: Record<string, string> = {
      raw: '01-原图',
      retouch: '02-试修',
      final: '03-终稿',
      plan: '00-计划',
      other: '04-其他',
    }
    const entries = []
    const manifest: Record<string, unknown>[] = []
    for (const f of files) {
      // 优先用 storage 从本地盘直接读：不经过网络，天然没有 SSRF 面。
      // 以前是直接 fetch(f.url)，任何写进 order_files.url 的内网地址都会被导出成 zip。
      const key = keyFromUrl(f.url)
      let buf: Buffer | null = null
      if (key) {
        try {
          // 本地盘驱动实现了 read；S3 驱动没有 read，落到下面 fetch 兜底
          buf = (await storage().read?.(key)) ?? null
        } catch {
          buf = null
        }
      }
      if (!buf) {
        try {
          buf = await fetchExportBuffer(f.url)
        } catch (e) {
          // 解析到内网/非法地址必须让导出显式失败（这是安全信号），
          // 单个文件 404/超时沿用老行为：跳过，不影响整单打包。
          const err = e as ApiError
          if (
            err.code === 'EXPORT_BLOCKED' ||
            err.code === 'BAD_EXPORT_URL' ||
            err.code === 'EXPORT_DNS_FAILED' ||
            err.code === 'EXPORT_BAD_REDIRECT' ||
            err.code === 'EXPORT_TOO_LARGE'
          ) {
            throw e
          }
          continue
        }
      }
      const dir = dirOf[f.kind] ?? '04-其他'
      entries.push({ name: `${dir}/${f.name}`, data: buf })
      manifest.push({ kind: f.kind, name: f.name, size: buf.length, url: f.url })
    }

    const summary = [
      `订单号：${order.order_no}`,
      `客户：${order.contact_name} ${order.contact_phone}`,
      `套系：${order.package_name}`,
      `拍摄：${String(order.scheduled_date).slice(0, 10)} ${order.slot_start}-${order.slot_end} · ${order.photographer}`,
      `地点：${order.location_detail}`,
      `金额：应收 ${(order.total_amount / 100).toFixed(2)} / 已付 ${(order.paid_amount / 100).toFixed(2)}`,
      `状态：${order.status}`,
      '',
      `文件 ${files.length} 个，沟通记录 ${messages.length} 条`,
      '',
      '沟通过程：',
      ...messages.map((m) => `[${m.stage}] ${m.sender === 'customer' ? '客户' : '工作室'} ${String(m.created_at).slice(0, 16)}：${m.body}`),
      '',
      '计划：',
      ...plans.map((p) => `${p.kind === 'client_brief' ? '客户需求' : '拍摄计划'} · ${p.status}${p.note ? ` · ${p.note}` : ''}`),
    ].join('\n')

    entries.push({ name: '交付说明.txt', data: Buffer.from(summary, 'utf8') })
    entries.push({
      name: 'manifest.json',
      data: Buffer.from(
        JSON.stringify({ order: mapOrder(order), files: manifest, messages, plans, exportedAt: new Date().toISOString() }, null, 2),
        'utf8',
      ),
    })

    const zip = buildZip(entries)
    res.setHeader('Content-Type', 'application/zip')
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${order.order_no}.zip"; filename*=UTF-8''${encodeURIComponent(`${order.order_no}.zip`)}`,
    )
    res.setHeader('Content-Length', String(zip.length))
    res.end(zip)
  }),
)

/* ---------------------------------------------------------------------------
 * 计划与设备确认（Windows 出计划，安卓端确认装包，回写同一批行）
 * ------------------------------------------------------------------------- */

const PLAN_BODY = z.object({
  kind: z.enum(['client_brief', 'studio_plan']).default('studio_plan'),
  note: z.string().trim().max(1000).optional(),
  pdfUrl: z.string().trim().max(800).optional(),
  status: z.enum(['draft', 'sent', 'approved', 'rejected']).default('draft'),
})

adminRouter.put(
  '/orders/:id/plan',
  h(async (req, res) => {
    const order = await loadOrder(req.params.id as string)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    assertOwnOrder(order, req.user!)
    const b = PLAN_BODY.parse(req.body ?? {})
    if (b.pdfUrl) assertStoredFileUrl(b.pdfUrl)
    const exist = await one<{ id: string }>('SELECT id FROM order_plans WHERE order_id = ? AND kind = ? LIMIT 1', [
      order.id,
      b.kind,
    ])
    const id = exist?.id ?? newId()
    if (exist) {
      await exec(
        'UPDATE order_plans SET note = ?, pdf_url = ?, status = ?, sent_at = IF(? = \'sent\', NOW(3), sent_at), approved_at = IF(? = \'approved\', NOW(3), approved_at) WHERE id = ?',
        [b.note ?? null, b.pdfUrl ?? null, b.status, b.status, b.status, id],
      )
    } else {
      await exec(
        'INSERT INTO order_plans (id, order_id, kind, status, note, pdf_url, sent_at, approved_at, created_by) VALUES (?,?,?,?,?,?,IF(? = \'sent\', NOW(3), NULL),IF(? = \'approved\', NOW(3), NULL),?)',
        [id, order.id, b.kind, b.status, b.note ?? null, b.pdfUrl ?? null, b.status, b.status, req.user!.id],
      )
    }
    await log(order.id, 'plan_save', req.user!.id, { kind: b.kind, status: b.status })
    ok(res, { id })
  }),
)

adminRouter.put(
  '/orders/:id/plan/equipment',
  h(async (req, res) => {
    const order = await loadOrder(req.params.id as string)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    assertOwnOrder(order, req.user!)
    const b = PLAN_EQ_BODY.parse(req.body ?? {})
    // 2026-12-06：桌面只发 items（新契约），planId 可选。
    //   - 传了：必须是本订单的计划，否则 404（防止拿别的单的 id 写进来）
    //   - 没传：用本单已有的 studio_plan；还没有就建一个空的草稿计划
    let plan: { id: string } | null = null
    if (b.planId) {
      plan = await one<{ id: string }>('SELECT id FROM order_plans WHERE id = ? AND order_id = ? LIMIT 1', [
        b.planId,
        order.id,
      ])
      if (!plan) throw ApiError.notFound('计划不存在', 'PLAN_NOT_FOUND')
    } else {
      plan = await one<{ id: string }>('SELECT id FROM order_plans WHERE order_id = ? AND kind = ? LIMIT 1', [
        order.id,
        STUDIO_PLAN_KIND,
      ])
      if (!plan) {
        const autoPlanId = newId()
        await exec('INSERT INTO order_plans (id, order_id, kind, status, created_by) VALUES (?,?,?,?,?)', [
          autoPlanId,
          order.id,
          STUDIO_PLAN_KIND,
          'draft',
          req.user!.id,
        ])
        plan = { id: autoPlanId }
        await log(order.id, 'plan_save', req.user!.id, { kind: STUDIO_PLAN_KIND, status: 'draft', auto: true })
      }
    }
    for (const it of b.items) {
      if (!it.equipmentId && !it.customLabel) throw ApiError.badRequest('设备要么选台账，要么写自定义名称', 'EQ_EMPTY')
    }
    await tx(async (conn) => {
      await conn.query('DELETE FROM plan_equipment WHERE plan_id = ?', [plan.id])
      let i = 0
      for (const it of b.items) {
        await conn.query(
          'INSERT INTO plan_equipment (id, plan_id, equipment_id, custom_label, role, sort, qty) VALUES (?,?,?,?,?,?,?)',
          [newId(), plan.id, it.equipmentId ?? null, it.customLabel ?? null, it.role, i, clampQty(it.qty)],
        )
        i += 1
      }
    })
    await log(order.id, 'plan_equipment_save', req.user!.id, { count: b.items.length })
    ok(res, { count: b.items.length })
  }),
)

/**
 * 设备出勤确认（安卓端「今日出行」调用）。
 *
 * 只改勾选状态，不动清单——清单是计划定的，现场只负责"带没带、能不能用"。
 * 幂等：同一批 id + state 重复上报，结果一样，断网重连可以放心重发。
 */
const CHECK_BODY = z.object({
  items: z
    .array(
      z.object({
        id: z.string().trim().length(26),
        state: z.enum(['none', 'packed', 'on_site', 'missing']),
        note: z.string().trim().max(200).optional(),
      }),
    )
    .min(1)
    .max(40),
})

adminRouter.post(
  '/orders/:id/equipment-check',
  h(async (req, res) => {
    const order = await loadOrder(req.params.id as string)
    if (!order) throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    assertOwnOrder(order, req.user!)
    const b = CHECK_BODY.parse(req.body ?? {})
    const ids = b.items.map((i) => i.id)
    const placeholders = ids.map(() => '?').join(',')
    const rows = await query<{ id: string }>(
      `SELECT e.id FROM plan_equipment e
         JOIN order_plans p ON p.id = e.plan_id
        WHERE p.order_id = ? AND e.id IN (${placeholders})`,
      [order.id, ...ids],
    )
    const allowed = new Set(rows.map((r) => r.id))
    let updated = 0
    for (const it of b.items) {
      if (!allowed.has(it.id)) continue
      await exec(
        'UPDATE plan_equipment SET check_state = ?, check_note = ?, checked_at = NOW(3), checked_by = ? WHERE id = ?',
        [it.state, it.note ?? null, req.user!.id, it.id],
      )
      updated += 1
    }
    const missing = await query<{ name: string }>(
      `SELECT COALESCE(q.name, e.custom_label) AS name
         FROM plan_equipment e
         LEFT JOIN equipment q ON q.id = e.equipment_id
         JOIN order_plans p ON p.id = e.plan_id
        WHERE p.order_id = ? AND e.check_state = 'missing'`,
      [order.id],
    )
    if (missing.length > 0) {
      await log(order.id, 'equipment_missing', req.user!.id, { items: missing.map((m) => m.name) })
    }
    ok(res, { updated, missing: missing.map((m) => m.name) })
  }),
)

