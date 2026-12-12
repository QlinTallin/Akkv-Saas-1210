import { ApiError } from '../http'

/**
 * 完单（finalize）前的业务校验，以及状态更新的乐观锁断言。
 *
 * 背景：完单以前只校验「商家选了哪种交付方式」，于是：
 *   · 没收钱的单可以直接点完单，客户白拿终稿；
 *   · 已取消的单还能被完单，退款和对账全乱；
 *   · 两个后台页面同时点动作，后写的无条件 UPDATE 会盖掉前一个状态。
 * 从 2026-12-12 起这些规则集中在这里，admin.ts 只负责调用。
 */

/** 只有「待付尾款」与「试修确认」两个状态可以完单：钱/交期到这一步才是可交付的 */
export const FINALIZABLE_STATUSES = ['pending_balance', 'retouch_review'] as const

export function assertOrderFinalizable(status: string): void {
  if ((FINALIZABLE_STATUSES as readonly string[]).includes(status)) return
  throw new ApiError(
    409,
    `当前订单状态为「${status}」，系统不允许在此状态下完单。` +
      '按设计，完单只允许发生在客户已经选完片、进入「待付尾款」（pending_balance）或「试修确认」（retouch_review）之后：' +
      '待付定金（pending_deposit）、待拍摄（waiting_shoot）、待拷贝（copying）、拷贝完成（copied）、客户选片中（selecting）都还没有走到交付环节，' +
      '请先按订单流程把拍摄、拷贝、选片、试修逐步推进到位；已取消（cancelled）的订单不能完单，需重新下单或走补单流程；' +
      '已交付（delivered）的订单也不能在原单上重复完单，确需重新交付请先与客户沟通并核对支付流水。' +
      '这样拦截是为了避免客户没拿到终稿、或已经退单的情况下被系统标记为已交付，影响后续对账、退款与统计。' +
      '特殊情况请联系管理员核对订单日志与支付记录后再处理，不要直接改数据库状态字段。',
    'ORDER_NOT_FINALIZABLE',
  )
}

export function assertOrderSettled(paidAmount: number, totalAmount: number): void {
  const paid = Number(paidAmount) || 0
  const total = Number(totalAmount) || 0
  if (paid >= total) return
  const gap = Math.max(0, total - paid)
  throw new ApiError(
    409,
    `订单尚未结清，不能完单：已收 ${(paid / 100).toFixed(2)} 元，应收 ${(total / 100).toFixed(2)} 元，还差 ${(gap / 100).toFixed(2)} 元。` +
      '完单意味着把终稿正式交付给客户，系统要求此时款项已经全部到账（在线支付回调或线下收款确认都可以），' +
      '否则会出现「客户已经拿到成品、商家还没收到钱」的坏账，后续再补收会非常被动。' +
      '请先在后台核对支付流水：如果客户已经在线支付，等回调到账后再点完单；如果是线下转账/现金，请先用「确认线下收款」把尾款记进系统；' +
      '若金额与订单不符，请先与客户确认补差或调整订单，不要为了赶流程直接点完单。' +
      '确实存在先交付后收款等特殊约定的，请联系管理员走人工审批并留下书面记录，不要绕过本校验。' +
      '本校验是只读判断，不会改动订单数据；补齐款项或重开订单后即可正常完单。',
    'UNPAID',
  )
}

/** 「用终稿打包」模式下一个终稿文件都没有：不能生成空取件包 */
export function noDeliveryFileError(): ApiError {
  return new ApiError(
    400,
    '选择了「用已上传的终稿做取件包」，但这一单目前没有任何终稿文件，无法完单。' +
      '终稿指商家在订单里通过「上传终稿」传上来的成品文件（kind=final），不是试修图、也不是选片预览；' +
      '如果文件还没传，请先上传至少一个终稿文件再完单；如果刚刚上传过但这里看不到，可能是文件还没写入完成或已被删除，请刷新订单后重新选择；' +
      '如果这一单的交付方式是外部网盘链接，请改选「填写外部网盘链接」并确认链接可以被客户正常打开。' +
      '系统不会生成空的取件包：空包发给客户等于没有交付，还会让订单提前进入已交付状态，影响交期统计和后续售后。' +
      '若确认文件存在但仍报错，请联系管理员检查对象存储与 order_files 记录是否一致，' +
      '并确认上传文件没有被误删或标记为其他用途。',
    'NO_DELIVERY_FILE',
  )
}

/**
 * 状态更新类动作的乐观锁断言：SQL 必须带 `AND status = ?`（旧状态），
 * affectedRows === 0 说明订单刚被别处改过，让调用方刷新重试，而不是静默覆盖。
 */
export function assertStateChanged(affectedRows: number): void {
  if (affectedRows > 0) return
  throw new ApiError(409, '订单刚被别处改过，请刷新后重试', 'STATE_CHANGED')
}
