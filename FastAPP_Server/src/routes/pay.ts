import { Router } from 'express'
import { tx } from '../db'
import { ApiError, h } from '../http'
import { decryptNotifyResource, verifyNotifySignature } from '../lib/wxpay'
import { assertTransition, type OrderStatus } from '../lib/order-status'
import { newId } from '../lib/id'

export const payRouter = Router()

/**
 * 商户单号 → (订单号, 阶段)。下单时 out_trade_no = order_no + 'D' | 'B'。
 * 纯函数，单测直接覆盖：'...D' 是定金，'...B' 是尾款，其它后缀按定金兼容老单。
 */
export function parseOutTradeNo(outTradeNo: string): { orderNo: string; stage: 'deposit' | 'balance' } {
  const suffix = outTradeNo.slice(-1)
  const stage: 'deposit' | 'balance' = suffix === 'B' ? 'balance' : 'deposit'
  return { orderNo: outTradeNo.slice(0, -1), stage }
}

/**
 * POST /api/pay/notify —— 微信支付回调
 *
 * 老系统的回调有三个洞，这里逐个堵上：
 *   1. 不验签 → 任何人伪造一个 POST 就能把订单改成已付。现在生产环境必须配平台证书，缺证书直接拒绝。
 *   2. 金额不符只打日志 → 现在金额不等就 400 且不落库（宁可人工处理，也不能少收钱当收到）。
 *   3. 没有幂等 → 微信会重试回调，现在先查 payments 是否已 paid，已付就直接 200 返回。
 */
payRouter.post(
  '/notify',
  h(async (req, res) => {
    const rawBody = (req as unknown as { rawBody?: string }).rawBody ?? ''
    verifyNotifySignature(req.headers as Record<string, unknown>, rawBody)

    const body = req.body as {
      resource?: { ciphertext: string; nonce: string; associated_data?: string }
      event_type?: string
    }
    if (!body?.resource) throw ApiError.badRequest('回调缺少 resource', 'PAY_BAD_BODY')

    const data = decryptNotifyResource(body.resource) as {
      out_trade_no?: string
      transaction_id?: string
      trade_state?: string
      amount?: { total?: number }
    }

    const outTradeNo = String(data.out_trade_no ?? '')
    const paidCents = Number(data.amount?.total ?? 0)
    if (!outTradeNo) throw ApiError.badRequest('回调缺少 out_trade_no', 'PAY_BAD_BODY')

    // 下单时 out_trade_no = order_no + 'D' | 'B'
    const { orderNo, stage } = parseOutTradeNo(outTradeNo)

    // 幂等 + 并发安全：订单行、支付单行都在同一个事务里先锁后判。
    // 微信重复回调 / 同一笔支付的两个并发回调，只有一个能把 paid_amount 加上去。
    const reply = await tx(async (conn) => {
      const [orderRows] = (await conn.query(
        'SELECT id, status, deposit_amount, balance_amount, total_amount FROM orders WHERE order_no = ? LIMIT 1 FOR UPDATE',
        [orderNo],
      )) as unknown as [
        Array<{ id: string; status: string; deposit_amount: number; balance_amount: number; total_amount: number }>,
      ]
      const order = orderRows[0]
      if (!order) {
        console.error('[pay] 回调找不到订单', outTradeNo)
        throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
      }

      if (data.trade_state !== 'SUCCESS') {
        // 不把已经 paid 的单改回 failed
        await conn.query('UPDATE payments SET status = ? WHERE order_id = ? AND stage = ? AND status <> ?', [
          'failed',
          order.id,
          stage,
          'paid',
        ])
        return { code: 'SUCCESS', message: 'ignored non-success state' }
      }

      const expected = stage === 'deposit' ? order.deposit_amount : order.balance_amount
      if (paidCents !== expected) {
        // 金额不符：不落库，留日志给人工处理
        console.error(`[pay] 金额不符 order=${order.id} stage=${stage} 期望=${expected} 实际=${paidCents}`)
        throw ApiError.badRequest('支付金额与订单不符', 'PAY_AMOUNT_MISMATCH')
      }

      const [payRows] = (await conn.query('SELECT status FROM payments WHERE order_id = ? AND stage = ? LIMIT 1 FOR UPDATE', [
        order.id,
        stage,
      ])) as unknown as [Array<{ status: string }>]
      if (payRows[0]?.status === 'paid') {
        // 已经处理过：直接返回成功（微信要求 200，否则会一直重试）
        return { code: 'SUCCESS', message: 'already paid' }
      }

      // 支付与取消/交付竞态：订单已经取消（或已交付）时，钱到了也不能入账。
      //   · cancelled：客户取消后支付的款项要退款，payments 标记 refund_pending 留给商家处理；
      //   · delivered：订单已交付，再回调说明是重复/迟到支付，同样不能二次加 paid_amount。
      // 两种情况都返回 SUCCESS（微信要求 200，否则会无限重试），但绝不改订单状态与金额。
      if (order.status === 'cancelled' || order.status === 'delivered') {
        await conn.query(
          `INSERT INTO payments (id, order_id, stage, amount, provider, status, transaction_id, paid_at)
           VALUES (?,?,?,?,?,?,?,NOW())
           ON DUPLICATE KEY UPDATE
             status = IF(status = 'paid', status, 'refund_pending'),
             transaction_id = VALUES(transaction_id),
             paid_at = NOW()`,
          [newId(), order.id, stage, paidCents, 'wechat', 'refund_pending', data.transaction_id ?? null],
        )
        console.warn(
          `[pay] 订单 ${order.id} 状态=${order.status}，回调不入账：payments 标记 refund_pending ` +
            `stage=${stage} out_trade_no=${outTradeNo} transaction_id=${data.transaction_id ?? ''}`,
        )
        await conn.query('INSERT INTO order_logs (id, order_id, action, actor_id, payload) VALUES (?,?,?,?,?)', [
          newId(),
          order.id,
          `pay_refund_pending_${stage}`,
          null,
          JSON.stringify({
            reason: order.status,
            amount: paidCents,
            transactionId: data.transaction_id ?? null,
            outTradeNo,
          }),
        ])
        return { code: 'SUCCESS', message: `order ${order.status}, payment marked refund_pending` }
      }

      await conn.query(
        `INSERT INTO payments (id, order_id, stage, amount, provider, status, transaction_id, paid_at)
         VALUES (?,?,?,?,?,?,?,NOW())
         ON DUPLICATE KEY UPDATE status = 'paid', transaction_id = VALUES(transaction_id), paid_at = NOW()`,
        [newId(), order.id, stage, paidCents, 'wechat', 'paid', data.transaction_id ?? null],
      )

      if (stage === 'deposit' && order.status === 'pending_deposit') {
        assertTransition(order.status as OrderStatus, 'waiting_shoot', 'system')
        // 只有本次事务里从 pending_deposit 走到这里才会加金额，重复回调在上面已经 return
        await conn.query('UPDATE orders SET status = ?, paid_amount = paid_amount + ? WHERE id = ?', [
          'waiting_shoot',
          paidCents,
          order.id,
        ])
      } else if (
        stage === 'balance' &&
        (order.status === 'pending_balance' || order.status === 'retouch_review')
      ) {
        assertTransition(order.status as OrderStatus, 'delivered', 'system')
        await conn.query('UPDATE orders SET status = ?, paid_amount = total_amount WHERE id = ?', ['delivered', order.id])
      }

      await conn.query('INSERT INTO order_logs (id, order_id, action, actor_id, payload) VALUES (?,?,?,?,?)', [
        newId(),
        order.id,
        `paid_${stage}`,
        null,
        JSON.stringify({ amount: paidCents, transactionId: data.transaction_id }),
      ])
      return { code: 'SUCCESS', message: 'ok' }
    })

    res.status(200).json(reply)
  }),
)
