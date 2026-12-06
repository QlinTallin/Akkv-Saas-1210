/**
 * 订单状态 —— 商家端的唯一真源。
 *
 * 规则全部来自后端 `src/lib/order-status.ts`：前端只做展示与"能点哪些按钮"，
 * 真正的拦截在服务端（409）。前端这份表如果和后端不一致，表现为"点了报错"，
 * 而不是"数据被写坏"。
 *
 * 2026-12-06：后端把交付流程重排成八态（老 waiting_retouch 拆成 copying/copied，
 * 新增 selecting）。这里同步成八态，并且**所有读取都走 statusMeta()**：
 * 后端哪怕先上线一个新状态，前端也只是显示"未知状态"，绝不能再把整页崩掉。
 */
export type OrderStatus =
  | 'pending_deposit'
  | 'waiting_shoot'
  | 'copying'
  | 'copied'
  | 'selecting'
  | 'retouch_review'
  | 'pending_balance'
  | 'delivered'
  | 'cancelled'

export type MerchantAction =
  | 'start_shoot'
  | 'end_shoot'
  | 'mark_shot'
  | 'copy_done'
  | 'open_select'
  | 'close_select'
  | 'upload_retouch'
  | 'confirm_offline_payment'
  | 'send_delivery'
  | 'reschedule'
  | 'cancel'

export type StatusTone = 'primary' | 'secondary' | 'success' | 'warning' | 'danger' | 'muted'

export interface StatusMeta {
  label: string
  /** 八态进度里的第几步，0 = 不在主流程（已取消/未知） */
  step: number
  tone: StatusTone
}

/** 八态 + 已取消。step 必须和下面 FLOW 的顺序一一对应。 */
export const STATUS: Record<OrderStatus, StatusMeta> = {
  pending_deposit: { label: '待付定金', step: 1, tone: 'warning' },
  waiting_shoot: { label: '待拍摄', step: 2, tone: 'secondary' },
  copying: { label: '待拷贝', step: 3, tone: 'secondary' },
  copied: { label: '拷贝完成', step: 4, tone: 'secondary' },
  selecting: { label: '客户选图', step: 5, tone: 'primary' },
  retouch_review: { label: '试修待确认', step: 6, tone: 'primary' },
  pending_balance: { label: '待付尾款', step: 7, tone: 'warning' },
  delivered: { label: '已交付', step: 8, tone: 'success' },
  cancelled: { label: '已取消', step: 0, tone: 'muted' },
}

/** 进度条只列八态，已取消不进条 */
export const FLOW: OrderStatus[] = [
  'pending_deposit',
  'waiting_shoot',
  'copying',
  'copied',
  'selecting',
  'retouch_review',
  'pending_balance',
  'delivered',
]

const UNKNOWN_META: Omit<StatusMeta, 'label'> = { step: 0, tone: 'muted' }

/**
 * 唯一安全的读状态方式。
 *
 * 为什么必须有它：`STATUS[order.status]` 遇到后端新状态会返回 undefined，
 * 再读 `.tone` 就是线上那次 P0 崩溃（OrderCard.tsx:27）。
 * 这里对 unknown / 空值一律回退成灰色标签，标签文字直接显示原始状态码，
 * 方便真机上第一眼看出"后端多了个什么状态"。
 */
export function statusMeta(status: string | null | undefined): StatusMeta {
  if (status && Object.prototype.hasOwnProperty.call(STATUS, status)) {
    return STATUS[status as OrderStatus]
  }
  return { ...UNKNOWN_META, label: status || '未知状态' }
}

export interface ActionMeta {
  label: string
  tone: 'primary' | 'danger' | 'default'
  /** 需要二次确认（收钱、取消这类不可逆的） */
  confirm?: string
}

export const ACTION: Record<MerchantAction, ActionMeta> = {
  // 到场打卡：不推进状态，只记到场时间；安卓端据此正计时，客户也能看到
  start_shoot: {
    label: '我已到场，开始计时',
    tone: 'primary',
    confirm: '确认已经到现场？打卡后开始计时，客户也能看到到场时间。',
  },
  // 结束拍摄（2026-12-06）：只收口「净拍摄时长」，不推进订单状态。
  // 摄影师在路上、收工后开车的时间都要扣掉，所以结束的那一刻就该收口，
  // 不能等 mark_shot（拍摄完成 → 待拷贝）才停表。结束态详情页显示「拍摄 N 分钟 · 不含路程」。
  end_shoot: {
    label: '结束拍摄',
    tone: 'default',
    confirm: '结束后不再计时，路程时间不计入。',
  },
  mark_shot: { label: '拍摄完成，进入拷贝', tone: 'primary' },
  copy_done: { label: '绑定文件夹，标记拷贝完成', tone: 'primary' },
  open_select: {
    label: '开放客户选图',
    tone: 'primary',
    confirm: '开放后客户会在小程序里看到这组图并开始选图。确定开放？',
  },
  close_select: { label: '关闭选图', tone: 'default' },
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

/**
 * 当前状态下商家能做什么。和后端 `PATCH /api/admin/orders/:id` 的 action 一一对应。
 *
 * 有意的取舍：
 * - `copy_done` 必须带 folder，真机上弹 CopySheet 填目录（和桌面端一致）。
 * - `open_select` / `close_select` 后端有，详情页也补上，否则 copied/selecting
 *   两态在手机上会变成"没有按钮可点"的死路，只能回桌面端。
 * - `waiting_shoot` 不再放 confirm_offline_payment：此时定金已收，再确认一次
 *   后端会报 SAME_STATUS（已付定金 → 已付定金）。
 * - `end_shoot`（结束拍摄）故意不在这里的按钮列表里：它属于计时卡自己的动作，
 *   由订单详情 ShootTimerCard 按 startedAt/shootEndedAt 决定显不显示，避免两个按钮重复。
 */
export function actionsFor(status: OrderStatus, paidAmount = 0, totalAmount = 0): MerchantAction[] {
  switch (status) {
    case 'pending_deposit':
      return ['confirm_offline_payment', 'reschedule', 'cancel']
    case 'waiting_shoot':
      return ['start_shoot', 'mark_shot', 'reschedule', 'cancel']
    case 'copying':
      return ['copy_done', 'reschedule', 'cancel']
    case 'copied':
      return ['open_select', 'upload_retouch', 'reschedule', 'cancel']
    case 'selecting':
      return ['upload_retouch', 'close_select', 'reschedule', 'cancel']
    case 'retouch_review':
      return ['upload_retouch', 'open_select', 'confirm_offline_payment', 'reschedule', 'cancel']
    case 'pending_balance':
      // 尾款没结清时不能交付，否则等于白送
      return paidAmount < totalAmount
        ? ['confirm_offline_payment', 'reschedule', 'cancel']
        : ['send_delivery', 'reschedule', 'cancel']
    case 'delivered':
    case 'cancelled':
      return []
    default:
      // 后端出现前端还不认识的状态时，不提供任何会 409 的按钮
      return []
  }
}

/** 现在最该做的那一件事，工作台用它排序 */
export function priorityOf(status: OrderStatus): number {
  switch (status) {
    case 'waiting_shoot':
      return 0
    case 'copying':
      return 1
    case 'copied':
      return 2
    case 'selecting':
      return 3
    case 'retouch_review':
      return 4
    case 'pending_balance':
      return 5
    case 'pending_deposit':
      return 6
    default:
      return 9
  }
}
