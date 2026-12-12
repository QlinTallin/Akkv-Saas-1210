import { one } from '../db'
import { depositRuleFrom, type DepositRule } from './money'

/**
 * 定金规则的唯一读取入口。
 *
 * 之前 admin.ts 与 orders.ts 各写了一份一模一样的 loadPaymentRule/loadDepositRule，
 * 改默认值要改两处，容易出现「后台显示 30%、下单按 50% 算」这种事故。
 * 现在统一从这里读 settings.payment，再由 money.depositRuleFrom 做兜底与夹取。
 */
export async function loadDepositRule(): Promise<DepositRule> {
  const row = await one<{ v: unknown }>('SELECT v FROM settings WHERE k = ? LIMIT 1', ['payment'])
  return depositRuleFrom(row?.v)
}
