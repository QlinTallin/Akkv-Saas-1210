import { View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { api } from '@/api'
import { useAuth } from '@/auth/AuthProvider'
import { PageShell } from '@/components/layout/PageShell'
import { BookingNotice } from '@/components/biz/BookingNotice'
import { MonthCalendar } from '@/components/biz/MonthCalendar'
import { PackagePicker } from '@/components/biz/PackagePicker'
import { PriceSummary } from '@/components/biz/PriceSummary'
import { SlotPicker } from '@/components/biz/SlotPicker'
import { Button } from '@/components/ui/Button'
import { Chip } from '@/components/ui/Chip'
import { Field } from '@/components/ui/Field'
import { FormSection } from '@/components/ui/FormSection'
import { Sheet } from '@/components/ui/Sheet'
import { FillRow } from '@/components/common/FillRow'
import { useBookingDraft } from '@/hooks/useBookingDraft'
import { useForm } from '@/hooks/useForm'
import { invalidate, useMutation } from '@/hooks/useQuery'
import { useSheet } from '@/hooks/useSheet'
import { clearBookingDraft, saveBookingDraft } from '@/lib/booking-draft'
import { toast } from '@/lib/feedback'
import { routes } from '@/lib/navigate'
import { SERVICE_TYPE_LABEL } from '@/shared/constants'
import type { CreateOrderInput } from '@/shared/types'

const PHONE_RE = /^1[3-9]\d{9}$/

/** 预约：选摄影师 → 选日期 → 选时段 → 选套餐 → 填联系方式 */
export default function BookingPage() {
  const draft = useBookingDraft()
  const { user } = useAuth()
  const guide = useSheet()
  const form = useForm({
    initial: {
      name: draft.restoredContact?.name ?? '',
      phone: draft.restoredContact?.phone ?? '',
      wechat: draft.restoredContact?.wechat ?? '',
      note: draft.restoredContact?.note ?? '',
    },
    validate: (v) => {
      const errors: Record<string, string> = {}
      if (!v.name.trim()) errors.name = '请填写称呼'
      if (!PHONE_RE.test(v.phone.trim())) errors.phone = '请填写 11 位手机号'
      return errors
    },
  })

  /**
   * 从绑手机页返回时预约页如果还在栈里，内存状态没丢，storage 里那份副本就没用了；
   * 如果页面被重建（H5 / 小程序重启），草稿在渲染时已经被 useBookingDraft 取走并恢复。
   */
  Taro.useDidShow(() => clearBookingDraft())

  /** 游客（后端标记 isGuest）才需要提示"只能浏览" */
  const isGuest = Boolean(user?.isGuest)

  /** 把当前选择写进 storage：去绑手机号会离开本页，回来/重建时靠它恢复 */
  const persistDraft = () => {
    if (!draft.date) return
    saveBookingDraft({
      photographer: draft.photographer,
      date: draft.date,
      packageId: draft.packageId,
      slotStart: draft.slot?.start,
      guestCount: draft.guestCount,
      locationType: draft.locationType,
      contactName: form.values.name,
      contactPhone: form.values.phone,
      contactWechat: form.values.wechat,
      note: form.values.note,
      savedAt: Date.now(),
    })
  }

  const goBindPhone = () => {
    guide.hide()
    persistDraft()
    void Taro.navigateTo({ url: routes.loginBind })
  }

  const create = useMutation((input: CreateOrderInput) => api.createOrder(input), {
    onSuccess: (order) => {
      clearBookingDraft()
      invalidate('orders')
      toast.success('预约成功，请支付定金')
      void Taro.redirectTo({ url: routes.orderPay(order.id) })
    },
    onError: (message, error) => {
      // 后端对未绑手机号的账号返回 403 LOGIN_REQUIRED：这里不弹 toast，弹引导弹层
      const needBindPhone =
        error.code === 'LOGIN_REQUIRED' || message.includes('绑定手机号') || error.isUnauthorized
      if (needBindPhone) {
        guide.show()
        return
      }
      toast.error(message)
    },
  })

  const ready = Boolean(draft.date && draft.slot && draft.packageId && draft.pkg)

  // 预约须知（简短版）来自后端 config.policies，改规则不用发版
  const tips = (draft.config.policies?.['booking.tips_brief'] ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  const submit = async () => {
    const ok = await form.submit()
    if (!ok || !draft.slot || !draft.pkg || !draft.date) return
    await create.run({
      photographer: draft.photographer,
      serviceType: draft.pkg.serviceType,
      packageId: draft.pkg.id,
      guestCount: draft.guestCount,
      scheduledDate: draft.date,
      slotStart: draft.slot.start,
      slotEnd: draft.slot.end,
      locationType: draft.locationType,
      locationDetail: '',
      contactName: form.values.name.trim(),
      contactPhone: form.values.phone.trim(),
      contactWechat: form.values.wechat.trim() || undefined,
      note: form.values.note.trim() || undefined,
    })
  }

  return (
    <PageShell loading={draft.loading} error={draft.error} onRetry={draft.reload} padded={false}>
      <View className="flex flex-col gap-4 px-5 pb-28 pt-3">
        {isGuest ? (
          <View
            className="flex items-center gap-2 rounded-2xl bg-primary/10 px-4 py-3"
            hoverClass="neu-btn-active"
            onClick={goBindPhone}
          >
            <View className="i-mdi-account-alert-outline h-5 w-5 shrink-0 text-primary" />
            <View className="min-w-0 flex-1 text-[12px] leading-relaxed text-primary">
              当前是游客模式，只能浏览；点这里绑定手机号后即可预约
            </View>
            <View className="i-mdi-chevron-right h-4 w-4 shrink-0 text-primary" />
          </View>
        ) : null}

        <FormSection title="摄影师" subtitle="两位风格不同，档期独立">
          <FillRow min={110} gap={8}>
            {draft.photographers.map((p) => (
              <Chip
                key={p.value}
                active={draft.photographer === p.value}
                className="w-full justify-center"
                onClick={() => draft.setPhotographer(p.value)}
              >
                {p.label}
              </Chip>
            ))}
          </FillRow>
          {draft.photographers.find((p) => p.value === draft.photographer)?.intro ? (
            <View className="mt-2 text-[12px] text-muted-foreground">
              {draft.photographers.find((p) => p.value === draft.photographer)?.intro}
            </View>
          ) : null}
        </FormSection>

        <FormSection title="拍摄日期" subtitle="灰点表示休息，红点表示约满">
          <MonthCalendar
            days={draft.days}
            selected={draft.date}
            onSelect={draft.setDate}
            onMonthChange={draft.setMonth}
          />
        </FormSection>

        {draft.date ? (
          <FormSection
            title="时段"
            subtitle={
              draft.pkg
                ? `${draft.date} · 拍摄 ${draft.dayDetail?.durationMin ?? draft.pkg.durationMin ?? 120} 分钟`
                : `${draft.date} · 先选套系`
            }
          >
            {draft.packageId ? (
              <SlotPicker
                slots={draft.slots}
                selected={draft.slot}
                loading={draft.slotsLoading}
                onSelect={draft.setSlot}
              />
            ) : (
              <View className="py-3 text-[12px] text-muted-foreground">
                选好套系后，这里会列出当天可约的时段
              </View>
            )}
          </FormSection>
        ) : null}

        <FormSection
          title="套系"
          subtitle={
            draft.dayKind === 'changzhao'
              ? '这天是场照日，只显示场照类套系'
              : draft.dayKind === 'zhengpian'
                ? '这天是正片日，只显示正片类套系'
                : '选完日期再选拍什么，时段按它的时长排'
          }
        >
          {draft.packages.length === 0 ? (
            <View className="py-3 text-[12px] text-muted-foreground">
              {draft.dayKind ? '这天没有可约的套系' : '暂无可约的套系'}
            </View>
          ) : (
            <PackagePicker
              packages={draft.packages}
              selectedId={draft.packageId}
              photographer={draft.photographer}
              onSelect={(p) => draft.setPackageId(p.id)}
            />
          )}
          {draft.pkg?.perPerson ? (
            <View className="mt-3 flex items-center justify-between">
              <View className="text-[15px] text-muted-foreground">
                人数（{draft.pkg.minGuests ?? 1} 人起）
              </View>
              <View className="flex items-center gap-3">
                <View
                  className="neu-inset h-7 w-7 rounded-full text-center leading-7"
                  onClick={() => draft.setGuestCount(Math.max(draft.pkg?.minGuests ?? 1, draft.guestCount - 1))}
                >
                  -
                </View>
                <View className="w-6 text-center text-[15px] font-medium">{draft.guestCount}</View>
                <View
                  className="neu-inset h-7 w-7 rounded-full text-center leading-7"
                  onClick={() => draft.setGuestCount(draft.guestCount + 1)}
                >
                  +
                </View>
              </View>
            </View>
          ) : null}
        </FormSection>

        <FormSection title="联系方式">
          <Field label="称呼" required value={form.values.name} onChange={(v) => form.set('name', v)} error={form.errors.name} placeholder="怎么称呼你" />
          <Field label="手机号" required type="number" maxlength={11} value={form.values.phone} onChange={(v) => form.set('phone', v)} error={form.errors.phone} placeholder="用于接收档期通知" />
          <Field label="微信号" value={form.values.wechat} onChange={(v) => form.set('wechat', v)} placeholder="方便拍摄前沟通" />
          <Field label="备注" multiline value={form.values.note} onChange={(v) => form.set('note', v)} placeholder="想要的风格、参考图、特殊要求" />
        </FormSection>

        {ready ? (
          <FormSection title="费用预估">
            <PriceSummary
              order={{
                packagePrice: draft.amounts.subtotal,
                guestCount: 1,
                discountAmount: 0,
                totalAmount: draft.amounts.total,
                depositAmount: draft.amounts.deposit,
                balanceAmount: draft.amounts.balance,
                paidAmount: 0,
              }}
            />
          </FormSection>
        ) : null}

        <BookingNotice tips={tips} onMore={() => void Taro.navigateTo({ url: routes.notice })} />
      </View>

      <View className="bottom-bar">
        <View className="flex items-center justify-between gap-3">
          <View className="min-w-0">
            <View className="text-[11px] text-muted-foreground">应付定金</View>
            <View className="text-[17px] font-semibold text-primary">¥{draft.amounts.deposit / 100}</View>
          </View>
          <Button variant="primary" size="lg" loading={create.submitting} disabled={!ready} onClick={submit}>
            {ready ? '提交预约' : '请先选日期与套系'}
          </Button>
        </View>
      </View>

      {/* 403 LOGIN_REQUIRED 的引导：告诉用户"去哪绑、绑了干什么用"，而不是只 toast 一句 */}
      <Sheet
        open={guide.open}
        title="预约需要先绑定手机号"
        subtitle="用于接收档期通知，只用在预约沟通上"
        onClose={guide.hide}
      >
        <View className="flex flex-col gap-3 pb-4 pt-2">
          <View className="text-[13px] leading-relaxed text-muted-foreground">
            绑定手机号后，档期确认、改期和交付通知都会发到这个号码；我们不会把它用于其它用途。你刚选好的套系、日期和时段会保留。
          </View>
          <Button variant="primary" size="lg" block onClick={goBindPhone}>
            去绑定
          </Button>
          <Button variant="ghost" size="md" block onClick={guide.hide}>
            再想想
          </Button>
        </View>
      </Sheet>
    </PageShell>
  )
}
