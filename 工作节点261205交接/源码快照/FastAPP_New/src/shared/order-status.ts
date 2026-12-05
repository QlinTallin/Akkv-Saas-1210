import type { Order, OrderStatus, UserRole } from './types'

/**
 * 订单状态机 —— 全新实现的核心。
 *
 * 老系统的做法是：一个 40 字段的 orders 表 + 6 个数据库触发器互相同步 +
 * 每个页面里自己 if/else 判断"现在该显示哪个按钮"。
 * 新系统：状态与动作的映射只在这里定义一份，页面只问 actionsFor()。
 *
 * 这是最适合写单元测试的地方（纯函数、无 IO、无 UI）。
 */

export type OrderAction =
  | 'pay_deposit'
  | 'pay_balance'
  | 'modify_location'
  | 'confirm_retouch'
  | 'write_retouch_feedback'
  | 'copy_delivery'
  | 'cancel'
  | 'mark_shot'
  | 'upload_retouch'
  | 'send_delivery'
  | 'confirm_offline_payment'
  | 'reschedule'

export const ACTION_META: Record<
  OrderAction,
  { label: string; tone: 'primary' | 'outline' | 'danger' | 'ghost'; primary?: boolean }
> = {
  pay_deposit: { label: '支付定金', tone: 'primary', primary: true },
  pay_balance: { label: '支付尾款', tone: 'primary', primary: true },
  modify_location: { label: '修改拍摄地点', tone: 'outline' },
  confirm_retouch: { label: '确认收图', tone: 'primary', primary: true },
  write_retouch_feedback: { label: '填写修改意见', tone: 'outline' },
  copy_delivery: { label: '复制下载链接', tone: 'primary', primary: true },
  cancel: { label: '取消订单', tone: 'ghost' },
  mark_shot: { label: '标记已拍摄', tone: 'primary', primary: true },
  upload_retouch: { label: '上传试修图', tone: 'primary', primary: true },
  send_delivery: { label: '交付成片', tone: 'primary', primary: true },
  confirm_offline_payment: { label: '确认线下收款', tone: 'outline' },
  reschedule: { label: '改签排期', tone: 'outline' },
}

/** 客户侧在各状态下可执行的动作（顺序即按钮顺序） */
const CLIENT_ACTIONS: Record<OrderStatus, OrderAction[]> = {
  pending_deposit: ['pay_deposit', 'cancel'],
  waiting_shoot: ['modify_location', 'cancel'],
  copying: [],
  copied: [],
  selecting: ['write_retouch_feedback'],
  retouch_review: ['write_retouch_feedback', 'confirm_retouch'],
  pending_balance: ['pay_balance'],
  delivered: ['copy_delivery'],
  cancelled: [],
}

/** 商家侧在各状态下可执行的动作 */
const MERCHANT_ACTIONS: Record<OrderStatus, OrderAction[]> = {
  pending_deposit: ['confirm_offline_payment', 'reschedule', 'cancel'],
  waiting_shoot: ['mark_shot', 'reschedule', 'cancel'],
  copying: ['mark_shot'],
  copied: ['upload_retouch'],
  selecting: ['upload_retouch'],
  retouch_review: [],
  pending_balance: ['confirm_offline_payment'],
  delivered: [],
  cancelled: [],
}

/** 状态 → 下一步（商家推进流程时用） */
const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  pending_deposit: 'waiting_shoot',
  waiting_shoot: 'copying',
  copying: 'copied',
  copied: 'retouch_review',
  selecting: 'retouch_review',
  retouch_review: 'pending_balance',
  pending_balance: 'delivered',
}

export function actionsFor(status: OrderStatus, role: UserRole): OrderAction[] {
  return role === 'customer' ? CLIENT_ACTIONS[status] : MERCHANT_ACTIONS[status]
}

/** 该动作是否推进状态（用于按钮高亮与流程提示） */
export const ADVANCING_ACTIONS: OrderAction[] = [
  'pay_deposit',
  'mark_shot',
  'upload_retouch',
  'confirm_retouch',
  'pay_balance',
]

export function isAdvancing(action: OrderAction): boolean {
  return ADVANCING_ACTIONS.includes(action)
}

export function nextStatus(status: OrderStatus): OrderStatus | null {
  return NEXT_STATUS[status] ?? null
}

export function isTerminal(status: OrderStatus): boolean {
  return status === 'delivered' || status === 'cancelled'
}

export function isCancellable(order: Pick<Order, 'status'>): boolean {
  return ['pending_deposit', 'waiting_shoot', 'copying', 'copied', 'selecting'].includes(order.status)
}

/** 客户在详情页最需要的一句话提示 */
export function hintFor(status: OrderStatus, role: UserRole): string {
  const client: Record<OrderStatus, string> = {
    pending_deposit: '支付定金后我们会锁定这个档期，请尽快完成支付',
    waiting_shoot: '档期已锁定，拍摄前 1 天我们会再确认一次地点',
    copying: '我们正在把照片拷到电脑，通常当天开始处理',
    copied: '照片已就位，我们马上开始精修',
    selecting: '可以在相册里选图了，选中的图会进入精修；预览带水印、暂不支持保存',
    retouch_review: '试修图已就绪，确认无误后即可进入尾款环节',
    pending_balance: '确认收图后支付尾款，我们会立即给出成片下载链接',
    delivered: '成片链接 7 天有效，建议先保存到自己的网盘',
    cancelled: '订单已取消，如需重新预约请再次下单',
  }
  const merchant: Record<OrderStatus, string> = {
    pending_deposit: '客户尚未支付定金，可改为线下收款后手动确认',
    waiting_shoot: '拍摄完成后点击「标记已拍摄」进入交付流程',
    copying: '照片还在卡里，拷进电脑并绑定文件夹后再往下走',
    copied: '可开放客户选图，也可以直接传试修',
    selecting: '选图进行中，客户确认后上传试修',
    retouch_review: '等待客户确认试修图',
    pending_balance: '尾款到账后点击「交付成片」上传网盘链接',
    delivered: '订单已完成',
    cancelled: '订单已取消',
  }
  return role === 'customer' ? client[status] : merchant[status]
}
