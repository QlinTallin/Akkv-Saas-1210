import { Redirect } from 'expo-router'

/**
 * 券码核销已合并进「营销管理 → 优惠券」页签：一张券展开后同时有
 * 生成券码 / 发放给客户 / 核销券码，不再需要独立的核销页。
 * 保留旧路由（重定向）以免历史入口或深链 404。
 */
export default function CouponsRedirect() {
  return <Redirect href="/(app)/(tabs)/marketing" />
}
