/**
 * 订单状态 —— 商家端的唯一真源。
 *
 * 规则全部来自后端 `src/lib/order-status.ts`：前端只做展示与"能点哪些按钮"，
 * 真正的拦截在服务端（409）。前端这份表如果和后端不一致，表现为"点了报错"，
 * 而不是"数据被写坏"。
 */
export type OrderStatus =
  | 'pending_deposit'
  | 'waiting_shoot'
  | 'waiting_retouch'
  | 'retouch_review'
  | 'pending_balance'
  | 'delivered'
  | 'cancelled'

export type MerchantAction =
  | 'mark_shot'
  | 'upload_retouch'
  | 'confirm_offline_payment'
  | 'send_delivery'
  | 'reschedule'
  | 'cancel'

export interface StatusMeta {
  label: string
  /** 六态进度里的第几步，0 = 不在主流程（已取消） */
  step: number
  tone: 'primary' | 'secondary' | 'success' | 'warning' | 'danger' | 'muted'
}

export const STATUS: Record<OrderStatus, StatusMeta> = {
  pending_deposit: { label: '待付定金', step: 1, tone: 'warning' },
  waiting_shoot: { label: '待拍摄', step: 2, tone: 'secondary' },
  waiting_retouch: { label: '待修图', step: 3, tone: 'primary' },
  retouch_review: { label: '试修中', step: 4, tone: 'primary' },
  pending_balance: { label: '待收尾款', step: 5, tone: 'warning' },
  delivered: { label: '已交付', step: 6, tone: 'success' },
  cancelled: { label: '已取消', step: 0, tone: 'muted' },
}

/** 进度条只列六态，已取消不进条 */
export const FLOW: OrderStatus[] = [
  'pending_deposit',
  'waiting_shoot',
  'waiting_retouch',
  'retouch_review',
  'pending_balance',
  'delivered',
]

export interface ActionMeta {
  label: string
  tone: 'primary' | 'danger' | 'default'
  /** 需要二次确认（收钱、取消这类不可逆的） */
  confirm?: string
}

export const ACTION: Record<MerchantAction, ActionMeta> = {
  mark_shot: { label: '标记拍摄完成', tone: 'primary' },
  upload_retouch: { label: '上传试修图', tone: 'primary' },
  confirm_offline_payment: {
    label: '确认线下收款',
    tone: 'primary',
    confirm: '确认已经收到这笔钱？确认后订单会推进到下一阶段。',
  },
  send_delivery: { label: '发送成片', tone: 'primary' },
  reschedule: { label: '改签', tone: 'default' },
  cancel: { label: '取消订单', tone: 'danger', confirm: '取消后时段会释放、券会退回。确定取消？' },
}

/** 当前状态下商家能做什么。和后端 assertTransition 一一对应。 */
export function actionsFor(status: OrderStatus, paidAmount = 0, totalAmount = 0): MerchantAction[] {
  switch (status) {
    case 'pending_deposit':
      return ['confirm_offline_payment', 'reschedule', 'cancel']
    case 'waiting_shoot':
      return ['mark_shot', 'confirm_offline_payment', 'reschedule', 'cancel']
    case 'waiting_retouch':
      return ['upload_retouch', 'reschedule', 'cancel']
    case 'retouch_review':
      return ['reschedule', 'cancel']
    case 'pending_balance':
      // 尾款没结清时不能交付，否则等于白送
      return paidAmount < totalAmount
        ? ['confirm_offline_payment', 'reschedule', 'cancel']
        : ['send_delivery', 'reschedule', 'cancel']
    case 'delivered':
    case 'cancelled':
      return []
    default:
      return []
  }
}

/** 现在最该做的那一件事，工作台用它排序 */
export function priorityOf(status: OrderStatus): number {
  switch (status) {
    case 'waiting_shoot':
      return 0
    case 'waiting_retouch':
      return 1
    case 'pending_balance':
      return 2
    case 'retouch_review':
      return 3
    case 'pending_deposit':
      return 4
    default:
      return 9
  }
}
