/**
 * 补录订单 INSERT 的参数构造。
 *
 * 单独拎出来是为了可测试：生产事故就是列顺序里的 user_id 写成了
 * `req.user!.id`（商家自己），而 SQL 是 27 列对 27 个占位符，类型检查
 * 和数据库都不会报错，只有客户在小程序里"看不到订单"这一个症状。
 * 这里用命名对象 + 固定顺序，让"哪个值进哪一列"看得见。
 */

export interface ManualOrderValues {
  orderId: string
  orderNo: string
  /** 客户 user_id：resolveOrderOwner() 的 target.userId，不是操作人 */
  userId: string
  photographer: string
  status: string
  serviceType: string
  packageId: string | null
  packageName: string
  packagePrice: number
  guestCount: number
  totalAmount: number
  depositAmount: number
  balanceAmount: number
  paidAmount: number
  date: string
  slotStart: string
  slotEnd: string
  durationMin: number
  bufferMin: number
  locationType: string
  locationDetail: string
  contactName: string
  contactPhone: string
  note: string
  /** is_backfill：1 = 补录（占位账号 / 显式指定客户） */
  backfill: number
  /** backfill_by：操作人 user_id */
  backfillBy: string
}

/** 与 admin.ts 中 INSERT INTO orders 的列顺序严格一致；discount_amount 是 SQL 字面量 0 */
export function manualOrderValues(v: ManualOrderValues): unknown[] {
  return [
    v.orderId,
    v.orderNo,
    v.userId,
    v.photographer,
    v.status,
    v.serviceType,
    v.packageId,
    v.packageName,
    v.packagePrice,
    v.guestCount,
    v.totalAmount,
    v.depositAmount,
    v.balanceAmount,
    v.paidAmount,
    v.date,
    v.slotStart,
    v.slotEnd,
    v.durationMin,
    v.bufferMin,
    v.locationType,
    v.locationDetail,
    v.contactName,
    v.contactPhone,
    v.note,
    v.backfill,
    v.backfillBy,
  ]
}
