import { View } from '@tarojs/components'
import { useDidShow } from '@tarojs/taro'
import { useRef } from 'react'
import { api } from '@/api'
import { OrderCard } from '@/components/biz/OrderCard'
import { PageShell } from '@/components/layout/PageShell'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/auth/AuthProvider'
import { useQuery } from '@/hooks/useQuery'
import { copyText, toast } from '@/lib/feedback'
import { go, goTab, routes } from '@/lib/navigate'
import { PHOTOGRAPHER_LABEL } from '@/shared/constants'

const MENUS = [
  { icon: 'i-mdi-ticket-percent-outline', label: '我的优惠券', to: routes.coupons },
  { icon: 'i-mdi-clipboard-text-clock-outline', label: '预约须知', to: routes.notice },
  { icon: 'i-mdi-message-text-outline', label: '问题反馈', to: routes.feedback },
  { icon: 'i-mdi-shield-lock-outline', label: '隐私政策', to: routes.privacy },
  { icon: 'i-mdi-list-box-outline', label: '已收集个人信息清单', to: routes.collectedInfo },
  { icon: 'i-mdi-share-all-outline', label: '第三方信息共享清单', to: routes.sharedInfo },
]

/**
 * 我的：账号卡 → 订单（直接展开，不折叠进卡片背后）→ 服务菜单 → 联系工作室。
 * 旧版把订单藏在一个"我的订单"二级页里，客户要确认付款状态得点两下。
 */
export default function ContactPage() {
  const { user, ready, logout, loginWithWechat } = useAuth()
  const { data: site } = useQuery('site', () => api.site())
  const orders = useQuery('orders', () => api.orders(), { enabled: Boolean(user) })
  const list = orders.data ?? []
  const needBind = Boolean(user) && (orders.errorCode === 'LOGIN_REQUIRED' || !user?.phone)

  // 从详情页返回时重新拉订单：刚在详情页看过消息，列表要刷新才能消掉红点
  const firstShow = useRef(true)
  useDidShow(() => {
    if (firstShow.current) {
      firstShow.current = false
      return
    }
    if (user) void orders.reload()
  })

  const login = async () => {
    try {
      await loginWithWechat()
      toast.success('登录成功')
    } catch {
      toast.error('登录失败，请重试')
    }
  }

  return (
    <PageShell loading={!ready || (orders.loading && !orders.data)} padded={false}>
      <View className="flex flex-col gap-4 px-4 pb-10 pt-4">
        <View className="neu-card flex flex-row items-center gap-3 p-4">
          <View className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
            <View className="i-mdi-account text-[26px] text-primary" />
          </View>
          <View className="min-w-0 flex-1">
            {user ? (
              <>
                <View className="truncate text-[17px] font-semibold text-foreground">{user.nickname}</View>
                <View className="mt-0.5 text-[13px] text-muted-foreground">
                  {user.role === 'customer'
                    ? user.isGuest
                      ? '游客身份 · 建议登录以免订单丢失'
                      : `客户 · ${user.phone ?? ''}`
                    : `${PHOTOGRAPHER_LABEL[user.photographer ?? 'qinglin']} · 商家`}
                </View>
              </>
            ) : (
              <>
                <View className="text-[17px] font-semibold text-foreground">未登录</View>
                <View className="mt-0.5 text-[13px] text-muted-foreground">登录后同步历史订单</View>
              </>
            )}
          </View>
          {!user ? (
            <Button size="sm" variant="primary" onClick={login}>
              微信登录
            </Button>
          ) : null}
        </View>

        <View className="flex flex-col gap-3">
          <View className="flex flex-row items-center justify-between px-1">
            <View className="text-[18px] font-bold text-foreground">我的订单</View>
            {user && !needBind && list.length > 0 ? (
              <View className="text-[13px] text-primary" onClick={() => go(routes.orders)}>
                全部 {list.length} 单
              </View>
            ) : null}
          </View>
          {!user ? (
            <View className="neu-card flex flex-col items-center gap-3 p-6">
              <View className="i-mdi-account-lock-outline text-[28px] text-muted-foreground/50" />
              <View className="text-[14px] text-muted-foreground">登录后查看你的订单</View>
              <Button size="sm" variant="primary" onClick={login}>
                微信登录
              </Button>
            </View>
          ) : needBind ? (
            <View className="neu-card flex flex-col items-center gap-3 p-6">
              <View className="i-mdi-cellphone-key text-[28px] text-muted-foreground/50" />
              <View className="text-[14px] text-muted-foreground">绑定手机号后，订单和工作室回复才会跟到你的账号上</View>
              <View className="flex flex-row gap-2">
                <Button size="sm" variant="primary" onClick={() => go(routes.loginBind)}>
                  绑定手机号
                </Button>
                <Button size="sm" variant="ghost" onClick={logout}>
                  换账号
                </Button>
              </View>
            </View>
          ) : orders.error ? (
            <View className="neu-card flex flex-col items-center gap-3 p-6">
              <View className="text-center text-[13px] text-muted-foreground">{orders.error}</View>
              <Button size="sm" onClick={() => void orders.reload()}>
                重试
              </Button>
            </View>
          ) : list.length === 0 ? (
            <View className="neu-card flex flex-col items-center gap-3 p-6">
              <View className="i-mdi-calendar-blank-outline text-[28px] text-muted-foreground/50" />
              <View className="text-[14px] text-muted-foreground">当前账号没有订单，挑一个套系吧</View>
              <Button size="sm" variant="primary" onClick={() => goTab(routes.booking)}>
                去预约
              </Button>
            </View>
          ) : (
            list.slice(0, 3).map((order) => (
              <OrderCard key={order.id} order={order} onClick={() => go(routes.orderPay(order.id))} />
            ))
          )}
        </View>

        <View className="neu-card overflow-hidden">
          {MENUS.map((menu, index) => (
            <View
              key={menu.label}
              className={`flex flex-row items-center justify-between px-5 py-3.5 ${index > 0 ? 'border-t border-border/40' : ''}`}
              onClick={() => go(menu.to)}
            >
              <View className="flex flex-row items-center gap-3">
                <View className={`${menu.icon} text-[20px] text-primary/70`} />
                <View className="text-[15px] text-foreground">{menu.label}</View>
              </View>
              <View className="i-mdi-chevron-right text-[20px] text-muted-foreground/40" />
            </View>
          ))}
        </View>

        <View className="neu-card p-4">
          <View className="text-[15px] font-medium text-foreground">联系工作室</View>
          <View className="mt-2 flex flex-col gap-2">
            <View
              className="flex flex-row items-center justify-between"
              onClick={() => site && copyText(site.studio.phone, '电话已复制')}
            >
              <View className="text-[13px] text-muted-foreground">电话</View>
              <View className="text-[13px] text-primary">{site?.studio.phone ?? '—'}</View>
            </View>
            <View
              className="flex flex-row items-center justify-between"
              onClick={() => site && copyText(site.studio.wechat, '微信号已复制')}
            >
              <View className="text-[13px] text-muted-foreground">微信</View>
              <View className="text-[13px] text-primary">{site?.studio.wechat ?? '—'}</View>
            </View>
          </View>
        </View>

        {user ? (
          <Button variant="ghost" block onClick={logout}>
            退出登录
          </Button>
        ) : null}

        <View className="pb-4 text-center text-[11px] text-muted-foreground/60">
          {site?.studio.name} · {site?.studio.mode}
        </View>
      </View>
    </PageShell>
  )
}
