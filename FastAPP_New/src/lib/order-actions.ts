import Taro from '@tarojs/taro'
import { api } from '@/api'
import { USE_MOCK } from '@/api/http'
import { confirm, copyText, toast } from '@/lib/feedback'
import type { OrderAction } from '@/shared/order-status'
import type { Order } from '@/shared/types'

/**
 * 订单动作的执行逻辑 —— 页面只决定"显示哪个按钮"，怎么发请求都在这里。
 * 旧版这段逻辑在订单详情页的 6 段 if/else 里，商家端又照抄了一遍（两边行为不一致）。
 */
export async function runOrderAction(action: OrderAction, order: Order): Promise<unknown> {
  switch (action) {
    case 'pay_deposit':
    case 'pay_balance': {
      const params = await api.pay(order.id, action === 'pay_deposit' ? 'deposit' : 'balance')
      if (USE_MOCK) {
        toast.success('模拟支付成功')
        return params
      }
      await Taro.requestPayment(params)
      toast.success('支付成功')
      return params
    }
    case 'confirm_retouch':
      return api.confirmRetouch(order.id)
    case 'copy_delivery':
      // 空链接不当作"已连接"：没拿到链接就明说，别让用户以为复制成功
      if (!order.downloadUrl) {
        toast.error('工作室还没给出下载链接，出片后会更新到这张订单')
        return order
      }
      await copyText(order.downloadUrl, '链接已复制', {
        fallbackTip: '微信不允许写入剪贴板，请长按订单里的链接手动复制',
      })
      return order
    case 'cancel':
      if (
        await confirm({
          title: '取消这个订单？',
          content: '取消后档期会释放，已付定金请联系客服处理',
          danger: true,
        })
      ) {
        return api.updateOrder(order.id, { status: 'cancelled' })
      }
      return order
    default:
      toast.info('该功能在下一版开放')
      return order
  }
}

/** 订单列表里"下一步"最多显示一个按钮，避免卡片变成工具栏 */
export function primaryActionOf(actions: OrderAction[]): OrderAction | undefined {
  return actions.find((a) => a !== 'cancel' && a !== 'modify_location')
}
