import { Text, View } from '@tarojs/components'
import Taro, { useDidShow, useRouter } from '@tarojs/taro'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/api'
import { USE_MOCK } from '@/api/http'
import { PageShell } from '@/components/layout/PageShell'
import { EmptyState } from '@/components/common/States'
import { RemoteImage } from '@/components/common/RemoteImage'
import { OrderReferences } from '@/components/biz/OrderReferences'
import { OrderStagePanel } from '@/components/biz/OrderStagePanel'
import { OrderStatusCard } from '@/components/biz/OrderStatusCard'
import { PriceSummary } from '@/components/biz/PriceSummary'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { FormSection } from '@/components/ui/FormSection'
import { Sheet } from '@/components/ui/Sheet'
import { useAuth } from '@/auth/AuthProvider'
import { invalidate, useMutation, useQuery } from '@/hooks/useQuery'
import { canRespondDeadline, deadlineMeta, fmtMd, fmtWhen, overdueDays } from '@/lib/deadline'
import { copyText, toast } from '@/lib/feedback'
import { runOrderAction } from '@/lib/order-actions'
import { getMessageReadAt, latestMessageAt, markMessagesRead } from '@/lib/order-messages'
import { go, routes } from '@/lib/navigate'
import { isHttpUrl, loadHttpImageTempPath } from '@/lib/image'
import { absoluteUrl } from '@/lib/url'
import { formatDate, formatDateTime, formatMessageTime, formatMoney } from '@/shared/format'
import { FEATURES } from '@/shared/features'
import { ACTION_META, actionsFor } from '@/shared/order-status'
import type { OrderAction } from '@/shared/order-status'
import type { Order } from '@/shared/types'

/** 订单相关接口在"会话不完整"时返回的错误码：统一转成登录/绑定引导，不显示后端原文 */
const LOGIN_CODES = ['UNAUTHORIZED', 'TOKEN_EXPIRED', 'USER_NOT_FOUND', 'LOGIN_REQUIRED']

/**
 * 试修图大图预览。
 * 微信新基础库同样禁止 previewImage 打开 http 地址（缩略图已走 downloadFile 临时文件，
 * 大图也得走同一条链路），所以先统一转成本地临时文件再 previewImage。
 */
async function previewRetouchImages(images: string[] | undefined, currentUrl: string): Promise<void> {
  const all = (images ?? []).map((item) => absoluteUrl(item)).filter(Boolean)
  const target = absoluteUrl(currentUrl)
  try {
    const localUrls = await Promise.all(
      all.map((item) => (process.env.TARO_ENV === 'weapp' && isHttpUrl(item) ? loadHttpImageTempPath(item) : item)),
    )
    if (localUrls.length === 0) return
    const index = all.indexOf(target)
    await Taro.previewImage({
      current: localUrls[index >= 0 ? index : 0],
      urls: localUrls,
    })
  } catch (error) {
    console.warn('[order-pay] 预览试修图失败', { current: target, error })
    toast.error('大图打不开，可能是图片地址无法访问')
  }
}

/**
 * 订单详情 + 支付
 * 结构对齐旧版：状态卡（大圆图标 + 状态胶囊 + 一句提示）→ 六态进度 → 预约信息 → 与工作室沟通 → 费用 → 试修图 / 成片。
 * 差异：动作按钮收进底部固定栏（旧版散落在 6 段 JSX 里，且每段各自判断权限）。
 *
 * 登录态边界：详情页曾经是"退出后点旧订单 → 直接显示后端 403 的'先绑定手机号再预约'"的现场。
 * 现在：未登录/失效 → 登录引导；没绑手机号 → 绑定引导；不是自己的单 → "当前账号没有这个订单"。
 */
export default function OrderPayPage() {
  const router = useRouter()
  const id = router.params.id ?? router.params.order_id ?? ''
  const { user, ready } = useAuth()
  // 未登录不拉数据：否则缓存里上一账号的订单会先闪一下。
  // ttl: 0 —— 订单状态变化很快（商家刚点完"已交付"，小程序还停在"待付尾款"就是这个坑），
  // 详情页每次挂载都找后端要一份新的，不吃 30 秒内存缓存。
  const { data: order, loading, error, errorCode, reload } = useQuery(`order:${id}`, () => api.order(id), {
    enabled: Boolean(id) && ready && Boolean(user),
    ttl: 0,
  })

  // 选图数据：只在"可以选图了"时拉，给详情页的大按钮显示进度
  const {
    data: selectionData,
    reload: reloadSelections,
  } = useQuery(`order-selections:${id}`, () => api.orderSelections(id), {
    enabled: Boolean(id) && ready && Boolean(user) && order?.status === 'selecting',
    ttl: 0,
  })

  const previewFiles = (selectionData?.files ?? []).filter((file) => Boolean(file.url))
  const previewCount = previewFiles.length
  const pickedCount = (selectionData?.selections ?? []).filter((item) => item.picked).length

  // 从选图页 / 大图 / 后台切回来：强制刷新订单（useDidShow 第一次与 mount 重复，跳过）
  const firstShow = useRef(true)
  useDidShow(() => {
    if (firstShow.current) {
      firstShow.current = false
      return
    }
    if (!id || !ready || !user) return
    void reload()
    // 选图进度也要重拉：刚从选图页回来时本地这份是旧的
    void reloadSelections()
  })

  const needBindLogin = Boolean(user) && (!user!.phone || user!.isGuest)
  const authBlocked = Boolean(errorCode && LOGIN_CODES.includes(errorCode))
  const notMine = errorCode === 'NOT_ORDER_OWNER' || errorCode === 'ORDER_NOT_FOUND'

  const act = useMutation((action: OrderAction) => (order ? runOrderAction(action, order) : Promise.resolve(null)), {
    onSuccess: () => void reload(),
    onError: (message) => toast.error(message),
  })

  // ---- 与工作室沟通：消息列表 + 发送 ----
  const [draft, setDraft] = useState('')
  const sendMessage = useMutation(() => api.sendOrderMessage(id, draft.trim()), {
    onSuccess: () => {
      setDraft('')
      toast.success('已发送给工作室')
      invalidate('orders')
      void reload()
    },
    onError: (message) => toast.error(message),
  })
  async function submitMessage() {
    if (!draft.trim()) {
      toast.error('写一句想说的话')
      return
    }
    await sendMessage.run()
  }

  // 打开详情页 = 看到工作室的最新回复：推进已读游标并作废列表缓存，返回时红点消失
  useEffect(() => {
    if (!order) return
    // 第一阶段客户侧不展示「与工作室沟通」，红点/已读也就不用管
    if (!FEATURES.customerChat) return
    if (latestMessageAt(order.messages) > getMessageReadAt(order.id)) {
      markMessagesRead(order)
      invalidate('orders')
    }
  }, [order])

  // ---- 交期承诺：客户确认 / 申请改期（双向确认里的客户半边）----
  const [changeOpen, setChangeOpen] = useState(false)
  const [changeNote, setChangeNote] = useState('')
  const acceptPromise = useMutation(() => api.acceptPromise(id), {
    onSuccess: () => {
      toast.success('已确认交期')
      void reload()
    },
    onError: (message) => toast.error(message),
  })
  const changePromise = useMutation(() => api.requestPromiseChange(id, changeNote.trim()), {
    onSuccess: () => {
      setChangeOpen(false)
      setChangeNote('')
      toast.success('已提交，等工作室确认')
      void reload()
    },
    onError: (message) => toast.error(message),
  })
  async function submitChange() {
    if (!changeNote.trim()) {
      toast.error('请写一句想改到什么时候')
      return
    }
    await changePromise.run()
  }

  // 没拿到成品链接时，"复制链接"这个动作整个去掉 —— 空链接不能装作"已连接"
  const actions = order
    ? actionsFor(order.status, 'customer').filter((action) => action !== 'copy_delivery' || Boolean(order.downloadUrl))
    : []
  const primary = actions.find((a) => ACTION_META[a].primary)
  const secondary = actions.filter((a) => a !== primary)
  const messages = order?.messages ?? []

  if (!id) {
    return (
      <PageShell empty emptyTitle="订单不存在" emptyDescription="请从「我的订单」重新进入">
        <View />
      </PageShell>
    )
  }

  if (!ready) return <PageShell loading />

  // 未登录 / 登录失效 / 未绑手机号：给对应引导，别把"先绑定手机号再预约"这种预约页文案搬过来
  if (!user || authBlocked) {
    return (
      <View className="px-6 pt-16">
        <EmptyState
          icon="i-mdi-account-lock-outline"
          title="请先登录"
          description={
            needBindLogin
              ? '当前登录状态不完整（未绑定手机号），登录并绑定手机号后即可查看订单和工作室回复'
              : '登录后查看订单详情和工作室回复'
          }
          action={
            <View className="flex flex-col items-center gap-2">
              <Button variant="primary" onClick={() => go(needBindLogin ? routes.loginBind : routes.login)}>
                {needBindLogin ? '去绑定手机号' : '去登录'}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => go(routes.orders)}>
                去看我的订单
              </Button>
            </View>
          }
        />
      </View>
    )
  }

  // 订单不属于当前账号（换账号登录的常见结果）：说清楚，而不是报错
  if (notMine) {
    return (
      <View className="px-6 pt-16">
        <EmptyState
          icon="i-mdi-package-variant-closed"
          title="当前账号没有这个订单"
          description="订单跟账号走：如果刚换过账号，请用下单时的微信或手机号登录；也可以用订单号联系工作室核对"
          action={
            <View className="flex flex-col items-center gap-2">
              <Button variant="primary" onClick={() => go(routes.orders)}>
                去看我的订单
              </Button>
              <Button variant="ghost" size="sm" onClick={() => go(routes.loginBind)}>
                绑定手机号
              </Button>
            </View>
          }
        />
      </View>
    )
  }

  return (
    <PageShell loading={loading && !order} error={error} onRetry={reload} padded={false}>
      {order ? (
        <View className="flex flex-col gap-4 px-4 pb-32 pt-4">
          <OrderStatusCard order={order} role="customer" />

          <View className="neu-card p-4">
            <OrderStagePanel order={order} />
          </View>

          {/* 选片：只有"可以选图了"且工作室传了 preview 图才出现，其它阶段不显示 */}
          {order.status === 'selecting' ? (
            <FormSection
              title="选片"
              subtitle="看缩略图点选想要精修的图，提交后工作室开始试修"
              extra={previewCount > 0 ? <Badge tone="muted">{pickedCount} / {previewCount}</Badge> : null}
            >
              {previewCount > 0 ? (
                <View className="flex flex-col gap-2">
                  <Button
                    variant="primary"
                    size="lg"
                    block
                    onClick={() => void go(routes.selectPhotos(order.id))}
                  >
                    {pickedCount > 0
                      ? `继续选片（已选 ${pickedCount} / ${previewCount} 张）`
                      : `开始选片（共 ${previewCount} 张）`}
                  </Button>
                  <View className="text-center text-[11px] leading-relaxed text-muted-foreground">
                    点一下选中，长按看大图；提交后会出现在商家端的选片结果里
                  </View>
                </View>
              ) : (
                <View className="rounded-xl bg-background/60 px-3 py-3 text-center text-[12px] leading-relaxed text-muted-foreground">
                  工作室还在上传待选图，上传好这里会出现「开始选片」按钮
                </View>
              )}
            </FormSection>
          ) : null}

          <FormSection title="预约信息" extra={<View className="text-[12px] text-muted-foreground">{order.orderNo}</View>}>
            <InfoRow label="套餐" value={order.packageName} />
            <InfoRow label="日期" value={`${formatDate(order.scheduledDate)} ${order.slotStart}-${order.slotEnd}`} />
            <InfoRow
              label={order.locationType === 'comic_con' ? '漫展地点' : '拍摄地点'}
              value={order.locationDetail || (order.locationType === 'comic_con' ? '漫展现场' : '外拍')}
            />
            <InfoRow label="摄影师" value={order.photographer === 'xiaqi' ? '夏七' : '青麟'} />
            <InfoRow label="联系人" value={`${order.contactName} · ${order.contactPhone}`} />
            <InfoRow label="下单时间" value={formatDateTime(order.createdAt)} />
            {order.note ? <InfoRow label="拍摄想法" value={order.note} /> : null}
          </FormSection>

          {/* 与工作室沟通 + 拍摄参考：第一阶段客户侧先整体关掉（FEATURES.customerChat）。
              真机反馈「点拍摄参考不会唤起图片上传」，且客户现阶段没必要和工作室沟通；
              代码保留不删，要恢复把 shared/features.ts 的开关改回 true 即可。商家侧不受影响。 */}
          {FEATURES.customerChat ? (
            <>
              {/* 与工作室沟通：客户侧唯一入口。消息靠右/靠左区分身份，样式参考桌面端订单详情 */}
              <FormSection
                title="与工作室沟通"
                subtitle="档期、地点、修图想法都可以直接问，工作室回复会显示在这里"
                extra={messages.length > 0 ? <Badge tone="muted">{messages.length} 条</Badge> : null}
              >
                <View className="flex flex-col gap-3">
                  {messages.length === 0 ? (
                    <View className="rounded-xl bg-background/60 px-3 py-3 text-center text-[12px] leading-relaxed text-muted-foreground">
                      还没有聊过。发送后工作室会在后台看到并回复，回复会同步到这张订单。
                    </View>
                  ) : (
                    messages.map((message, index) => (
                      <View
                        key={`${message.createdAt}-${index}`}
                        className={`flex flex-col ${message.sender === 'customer' ? 'items-end' : 'items-start'}`}
                      >
                        <View
                          className={`max-w-[85%] rounded-2xl px-3 py-2 text-[13px] leading-relaxed ${
                            message.sender === 'customer' ? 'bg-primary text-white' : 'bg-border/40 text-foreground'
                          }`}
                        >
                          {message.body}
                        </View>
                        <View className="mt-1 text-[10px] text-muted-foreground">{formatMessageTime(message.createdAt)}</View>
                      </View>
                    ))
                  )}
                  <Field
                    value={draft}
                    onChange={setDraft}
                    multiline
                    maxlength={1000}
                    placeholder="例如：12-24 那天几点到合适？修图想保留一点胶片颗粒感"
                    hint={`${draft.trim().length}/1000`}
                  />
                  <Button
                    variant="primary"
                    block
                    loading={sendMessage.submitting}
                    disabled={!draft.trim()}
                    onClick={() => void submitMessage()}
                  >
                    发送给工作室
                  </Button>
                </View>
              </FormSection>

              {/* 拍摄参考：客户传参考图 + 想拍的东西，工作室也能回；后端未上线时降级提示 */}
              <OrderReferences orderId={order.id} />
            </>
          ) : null}

          {/* 交期承诺：工作室确认日期 → 客户点确认；双方都点了才算"说好" */}
          <FormSection
            title="交期承诺"
            subtitle="工作室确认交图日期后，需要你点一下「确认接受」"
            extra={<Badge tone={deadlineMeta(order.deadlineState).tone}>{deadlineMeta(order.deadlineState).label}</Badge>}
          >
            <View className="flex flex-col gap-3">
              <View className="flex flex-row items-center justify-between gap-3">
                <View className="shrink-0 text-[12px] text-muted-foreground">承诺交付</View>
                <View className="min-w-0 flex-1 text-right text-[13px] font-medium text-foreground">
                  {order.deliverDeadline ? `${fmtMd(order.deliverDeadline)} 前交付` : '工作室还没确认'}
                </View>
              </View>
              {order.selectDeadline ? (
                <View className="flex flex-row items-center justify-between">
                  <View className="text-[12px] text-muted-foreground">选图截止</View>
                  <View className="text-[12px] text-foreground/80">{fmtMd(order.selectDeadline)}</View>
                </View>
              ) : null}
              {order.acceptedAt ? (
                <View className="text-[12px] text-success">
                  已确认 · {fmtWhen(order.acceptedAt)}
                </View>
              ) : null}
              {order.promiseChangeAt ? (
                <View className="text-[12px] text-warning">已提交改期申请，等工作室给出新日期</View>
              ) : null}
              {overdueDays(order) > 0 || order.deadlineState === 'overdue' ? (
                <View className="rounded-xl bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
                  已超期{overdueDays(order) > 0 ? ` ${overdueDays(order)} 天` : ''}，请联系工作室确认进度
                </View>
              ) : null}
              {canRespondDeadline(order) && !order.acceptedAt ? (
                <Button
                  variant="primary"
                  block
                  loading={acceptPromise.submitting}
                  onClick={() => void acceptPromise.run()}
                >
                  确认接受交期
                </Button>
              ) : null}
              {canRespondDeadline(order) ? (
                <Button variant="default" block onClick={() => setChangeOpen(true)}>
                  申请改期
                </Button>
              ) : null}
            </View>
          </FormSection>

          <FormSection title="费用">
            <PriceSummary order={order} />
          </FormSection>

          {order.retouchImages && order.retouchImages.length > 0 ? (
            <FormSection title="试修图" subtitle="点开看大图，确认后进入尾款">
              <View className="flex flex-row gap-2">
                {order.retouchImages.map((url) => (
                  <View key={url} className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-border/40">
                    <RemoteImage
                      className="h-full w-full"
                      src={url}
                      fallbackText="试修图加载失败"
                      onClick={() => {
                        void previewRetouchImages(order.retouchImages, url)
                      }}
                    />
                  </View>
                ))}
              </View>
            </FormSection>
          ) : null}

          {order.downloadUrl ? (
            <FormSection title="成片下载" subtitle="链接 30 天有效，建议转存网盘">
              {/* 微信小程序里 setClipboardData 可能被安全策略拒绝，所以链接做成可选中的文本兜底 */}
              <View className="rounded-xl bg-background/60 px-3 py-3">
                <View className="break-all text-[12px] leading-relaxed text-primary">
                  <Text selectable userSelect style={{ userSelect: 'text' }}>
                    {order.downloadUrl}
                  </Text>
                </View>
                <View className="mt-2 text-[11px] text-muted-foreground">长按上面的链接可全选复制</View>
              </View>
              <View className="mt-2 flex flex-row">
                <Button
                  variant="default"
                  size="sm"
                  onClick={() =>
                    void copyText(order.downloadUrl ?? '', '链接已复制', {
                      fallbackTip: '微信不允许写入剪贴板，请长按上面的链接手动复制',
                    })
                  }
                >
                  复制链接
                </Button>
              </View>
            </FormSection>
          ) : null}

          <View className="bottom-bar" style={{ paddingLeft: 16, paddingRight: 16 }}>
            <View className="flex flex-row items-center justify-between gap-3">
              <View className="min-w-0">
                <View className="text-[11px] text-muted-foreground">待付金额</View>
                <View className="text-[18px] font-semibold text-primary">
                  {formatMoney(Math.max(0, order.totalAmount - order.paidAmount))}
                </View>
              </View>
              <View className="flex flex-row items-center gap-2">
                {secondary.map((action) => (
                  <Button key={action} size="sm" variant="ghost" onClick={() => act.run(action)}>
                    {ACTION_META[action].label}
                  </Button>
                ))}
                {primary ? (
                  <Button
                    variant="primary"
                    loading={act.submitting}
                    onClick={() => act.run(primary)}
                  >
                    {ACTION_META[primary].label}
                  </Button>
                ) : null}
              </View>
            </View>
          </View>

          <Sheet
            open={changeOpen}
            title="申请改期"
            subtitle="写清希望改到什么时候、为什么，工作室会重新确认并通知你"
            onClose={() => setChangeOpen(false)}
            footer={
              <View className="flex flex-row gap-3">
                <View className="flex-1">
                  <Button block onClick={() => setChangeOpen(false)}>
                    取消
                  </Button>
                </View>
                <View className="flex-1">
                  <Button variant="primary" block loading={changePromise.submitting} onClick={() => void submitChange()}>
                    提交
                  </Button>
                </View>
              </View>
            }
          >
            <Field
              label="想改到什么时候 / 原因"
              value={changeNote}
              onChange={setChangeNote}
              multiline
              maxlength={500}
              placeholder="例如：12-26 那周出差，能否提前到 12-24 前交付？"
              hint={`${changeNote.trim().length}/500`}
            />
          </Sheet>
        </View>
      ) : null}
    </PageShell>
  )
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex flex-row items-start justify-between gap-4">
      <View className="shrink-0 text-[12px] text-muted-foreground">{label}</View>
      <View className="min-w-0 flex-1 text-right text-[12px] text-foreground">{value}</View>
    </View>
  )
}
