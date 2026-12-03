import { Router } from 'express'
import { exec, one, tx } from '../db'
import { ApiError, h } from '../http'
import { decryptNotifyResource, verifyNotifySignature } from '../lib/wxpay'
import { assertTransition, type OrderStatus } from '../lib/order-status'
import { newId } from '../lib/id'

export const payRouter = Router()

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
    const suffix = outTradeNo.slice(-1)
    const stage: 'deposit' | 'balance' = suffix === 'B' ? 'balance' : 'deposit'
    const orderNo = outTradeNo.slice(0, -1)

    const order = await one<
      {
        id: string
        status: string
        deposit_amount: number
        balance_amount: number
        total_amount: number
      }
    >('SELECT id, status, deposit_amount, balance_amount, total_amount FROM orders WHERE order_no = ? LIMIT 1', [orderNo])
    if (!order) {
      console.error('[pay] 回调找不到订单', outTradeNo)
      throw ApiError.notFound('订单不存在', 'ORDER_NOT_FOUND')
    }

    if (data.trade_state !== 'SUCCESS') {
      await exec('UPDATE payments SET status = ? WHERE order_id = ? AND stage = ?', ['failed', order.id, stage])
      res.status(200).json({ code: 'SUCCESS', message: 'ignored non-success state' })
      return
    }

    const expected = stage === 'deposit' ? order.deposit_amount : order.balance_amount
    if (paidCents !== expected) {
      // 金额不符：不落库，留日志给人工处理
      console.error(`[pay] 金额不符 order=${order.id} stage=${stage} 期望=${expected} 实际=${paidCents}`)
      throw ApiError.badRequest('支付金额与订单不符', 'PAY_AMOUNT_MISMATCH')
    }

    const existing = await one<{ status: string }>('SELECT status FROM payments WHERE order_id = ? AND stage = ? LIMIT 1', [
      order.id,
      stage,
    ])
    if (existing?.status === 'paid') {
      res.status(200).json({ code: 'SUCCESS', message: 'already paid' })
      return
    }

    await tx(async (conn) => {
      await conn.query(
        `INSERT INTO payments (id, order_id, stage, amount, provider, status, transaction_id, paid_at)
         VALUES (?,?,?,?,?,?,?,NOW())
         ON DUPLICATE KEY UPDATE status = 'paid', transaction_id = VALUES(transaction_id), paid_at = NOW()`,
        [newId(), order.id, stage, paidCents, 'wechat', 'paid', data.transaction_id ?? null],
      )

      if (stage === 'deposit' && order.status === 'pending_deposit') {
        assertTransition(order.status as OrderStatus, 'waiting_shoot', 'system')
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
    })

    res.status(200).json({ code: 'SUCCESS', message: 'ok' })
  }),
)
