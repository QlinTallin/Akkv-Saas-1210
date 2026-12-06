/**
 * 交期承诺 —— 「说好几天交图，系统能盯住」的那套计算。
 *
 * 三个关键词，别混：
 *   selectDeadline / deliverDeadline  两个截止日（DATE），下单时按 "拍摄日 + N 天" 自动算好写进订单；
 *                                     商家 PATCH /promise 时可以按实际排期改。
 *   promisedAt                         商家点「确认交期」的时刻（DATETIME(3)）。
 *   acceptedAt                         客户点「确认接受」的时刻（DATETIME(3)）。改了日期就要清空重确认。
 *
 * deadlineState 是**派生值**：不落库、只按行上的日期和时刻现算，避免出现"库里的状态
 * 和日期对不上"的双写 bug。八态状态机（order-status.ts）一行都不动。
 *
 * 这个文件是纯函数（只依赖 time.ts），测试见 tests/deadline.test.ts。
 */
import { addDays, todayStr } from './time'

/** 套系上可单独覆盖的两个 SLA 天数；没配（null/undefined）就回落到工作室默认 */
export interface SlaSource {
  slaSelectDays?: number | null
  slaDeliverDays?: number | null
}

/** 工作室默认天数（settings.policies.slaSelectDays / slaDeliverDays） */
export interface SlaDefaults {
  slaSelectDays: number
  slaDeliverDays: number
}

export interface Deadlines {
  selectDeadline: string | null
  deliverDeadline: string | null
}

export type DeadlineState = 'none' | 'promised' | 'accepted' | 'overdue' | 'change_requested'

/** 判决 deadlineState 需要的行上字段（mappers 的 ApiOrder 结构上兼容） */
export interface DeadlineSnapshot {
  status: string
  promisedAt?: string | null
  acceptedAt?: string | null
  promiseChangeAt?: string | null
  deliverDeadline?: string | null
}

/**
 * 只认正整数：套系里填 0 / 负数 / 脏数据都按"没配"处理，回落默认。
 * 读侧不做越界收敛（写入侧 zod 已经卡了 1–90 / 1–180），这里只防脏数据把交期算成过去。
 */
function positiveInt(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : fallback
}

/** 取这一单实际用的两个天数：套系值 ?? 工作室默认 */
export function resolveSlaDays(
  pkg: SlaSource | null | undefined,
  defaults: SlaDefaults,
): { selectDays: number; deliverDays: number } {
  return {
    selectDays: positiveInt(pkg?.slaSelectDays, defaults.slaSelectDays),
    deliverDays: positiveInt(pkg?.slaDeliverDays, defaults.slaDeliverDays),
  }
}

/** 下单时算两个截止日：基准是拍摄日 scheduledDate（YYYY-MM-DD） */
export function computeDeadlines(
  scheduledDate: string,
  pkg: SlaSource | null | undefined,
  defaults: SlaDefaults,
): Deadlines {
  const { selectDays, deliverDays } = resolveSlaDays(pkg, defaults)
  return {
    selectDeadline: addDays(scheduledDate, selectDays),
    deliverDeadline: addDays(scheduledDate, deliverDays),
  }
}

/**
 * 超期 = 今天已经晚于交付截止日，且这单还没交付。
 * 取消单不算超期（都取消了，谈不上违约）；没填交付截止日的单也算不出来。
 */
export function isOverdue(snapshot: DeadlineSnapshot, today: string = todayStr()): boolean {
  if (!snapshot.deliverDeadline) return false
  if (snapshot.status === 'delivered' || snapshot.status === 'cancelled') return false
  return today > snapshot.deliverDeadline
}

/**
 * 派生交期状态。优先级（从高到低）：
 *   overdue > change_requested > accepted > promised > none
 *
 * 为什么超期排最前：客户申请改期往往就是因为已经/快要超期了，工作台最该先看到红色超期，
 * 而不是被"待处理改期"盖住。客户已确认也不豁免超期 —— 确认过不等于按时交付了。
 * none 只出现在老订单（没有截止日）或取消单等算不出状态的情况；
 * 下单自动算出的日期不算"摄影确认"，所以 promised 仍然要 promisedAt 有值。
 */
export function deadlineStateOf(snapshot: DeadlineSnapshot, today: string = todayStr()): DeadlineState {
  if (isOverdue(snapshot, today)) return 'overdue'
  if (snapshot.promiseChangeAt) return 'change_requested'
  if (snapshot.acceptedAt) return 'accepted'
  if (snapshot.promisedAt) return 'promised'
  return 'none'
}

/**
 * 商家改期后 acceptedAt 怎么处理：
 *   两个截止日一个都没变 → 保留客户确认（只是重新点了一下"确认交期"）
 *   任一变了            → 清空 acceptedAt，客户必须重新确认（双向确认的核心规则）
 */
export function acceptedAtAfterPromiseChange(
  prev: Deadlines,
  next: Deadlines,
  acceptedAt: string | null | undefined,
): string | null {
  const changed =
    (prev.selectDeadline ?? null) !== (next.selectDeadline ?? null) ||
    (prev.deliverDeadline ?? null) !== (next.deliverDeadline ?? null)
  if (!changed) return acceptedAt ?? null
  return null
}

/** 给 API 行挂上派生状态：mappers 只改名，状态在路由层算 */
export function withDeadline<T extends DeadlineSnapshot>(
  order: T,
  today: string = todayStr(),
): T & { deadlineState: DeadlineState } {
  return { ...order, deadlineState: deadlineStateOf(order, today) }
}
