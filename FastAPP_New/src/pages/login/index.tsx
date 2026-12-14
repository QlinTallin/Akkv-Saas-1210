import { View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { useEffect, useState } from 'react'
import { api } from '@/api'
import { useAuth } from '@/auth/AuthProvider'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { toast } from '@/lib/feedback'
import { routes, goTab } from '@/lib/navigate'

const PHONE_RE = /^1[3-9]\d{9}$/
/** 后端验证码现在是 4–6 位数字；绑定手机号与手机号登录共用同一套校验 */
const CODE_RE = /^\d{4,6}$/

/**
 * 登录 —— 三条路径，对应后端的三个接口。
 * 微信登录是主路径：后端拿 code 换 openid，再用 openid 找回历史订单。
 *
 * 手机号登录：输入满 11 位自动发码（本地 mock / DEV_LOGIN 会把验证码带回来自动填入，
 * 真实后端只发短信、等用户填）。
 *
 * 绑定手机号（?bind=1）：后端已收紧为 { phone, code }，所以：
 *   - 已有登录态 → /api/bind-phone 校验短信码后把号码补到当前账号；
 *   - 无登录态   → 手机号+验证码登录即绑定。
 * 绑定是敏感操作，不自动发码，必须用户自己点「获取验证码」。
 */
export default function LoginPage() {
  const { loginWithWechat, loginWithPhone, loginAsGuest, bindPhone, token, user } = useAuth()
  /** 从预约页的引导进来：/pages/login/index?bind=1 —— 只补手机号，不切账号 */
  const router = Taro.useRouter()
  const bindMode = router.params?.bind === '1'
  /** 已有登录态（游客/微信）时直接调 /api/bind-phone 补绑；没有登录态只能手机号登录兼绑定 */
  const canBindDirectly = bindMode && Boolean(token)
  /** 只有开发构建才提示固定验证码；生产界面不出现任何写死的码 */
  const isDev = process.env.NODE_ENV === 'development'
  const [phone, setPhone] = useState(user?.phone ?? '')
  const [code, setCode] = useState('')
  const [countdown, setCountdown] = useState(0)
  const [sending, setSending] = useState(false)
  const [busy, setBusy] = useState<'wechat' | 'phone' | 'guest' | ''>('')

  useEffect(() => {
    if (countdown <= 0) return
    const timer = setTimeout(() => setCountdown((n) => n - 1), 1000)
    return () => clearTimeout(timer)
  }, [countdown])

  function done(tip: string) {
    toast.success(tip)
    setTimeout(() => {
      if (Taro.getCurrentPages().length > 1) Taro.navigateBack()
      else goTab(routes.home)
    }, 600)
  }

  /** 从绑手机页点"暂不绑定"：优先回上一页，直接打开本页时退回首页 */
  function goBack() {
    if (Taro.getCurrentPages().length > 1) Taro.navigateBack()
    else goTab(routes.home)
  }

  async function doPhoneLogin(phoneArg: string, codeArg: string, tip = '登录成功') {
    setBusy('phone')
    try {
      await loginWithPhone(phoneArg, codeArg)
      done(tip)
      return true
    } catch (e) {
      toast.error((e as Error).message || '登录失败')
      return false
    } finally {
      setBusy('')
    }
  }

  /**
   * 发码。
   * DEV_LOGIN 开启时后端会在响应里带 devCode：自动填进输入框（固定码不写死在界面），
   * 用户确认后手动提交；生产后端不带 devCode，只发短信。
   */
  async function sendCode(phoneArg: string): Promise<void> {
    setSending(true)
    try {
      const res = await api.sendPhoneCode(phoneArg)
      setCountdown(60)
      if (res.devCode) setCode(res.devCode.replace(/\D/g, '').slice(0, 6))
      toast.success('验证码已发送')
    } catch (e) {
      // 后端 message 直接透出（如「验证码已发送，请稍后再试」「输错太多次请 10 分钟后再试」）
      toast.error((e as Error).message || '发送失败')
    } finally {
      setSending(false)
    }
  }

  function onPhoneInput(raw: string) {
    const next = raw.replace(/\D/g, '').slice(0, 11)
    setPhone(next)
    // 登录页保持"输入满 11 位自动发码"；绑定是敏感操作，必须用户自己点「获取验证码」
    if (bindMode) return
    if (next.length === 11 && countdown === 0 && !sending && !busy) {
      void sendCode(next)
    }
  }

  function onCodeInput(raw: string) {
    setCode(raw.replace(/\D/g, '').slice(0, 6))
  }

  async function onWechat() {
    setBusy('wechat')
    try {
      await loginWithWechat()
      done('登录成功')
    } catch (e) {
      toast.error((e as Error).message || '微信登录失败')
    } finally {
      setBusy('')
    }
  }

  async function onPhoneLogin() {
    if (!PHONE_RE.test(phone)) {
      toast.error('请输入正确的手机号')
      return
    }
    if (!CODE_RE.test(code.trim())) {
      toast.error('请输入 4-6 位验证码')
      return
    }
    await doPhoneLogin(phone, code.trim())
  }

  /**
   * 只绑手机号模式：
   * - 已有登录态（游客/微信账号）→ /api/bind-phone 校验短信验证码后把手机号补到当前账号，订单归属不变；
   * - 没有登录态（token 过期/直接打开链接）→ 手机号+验证码登录，等价于用手机号建号并绑定。
   * 后端已收紧为 { phone, code }，两种路径都必须带验证码。
   */
  async function onBindPhone() {
    if (!PHONE_RE.test(phone)) {
      toast.error('请输入正确的手机号')
      return
    }
    const codeValue = code.trim()
    if (!CODE_RE.test(codeValue)) {
      toast.error('请输入 4-6 位验证码')
      return
    }
    setBusy('phone')
    try {
      if (canBindDirectly) {
        await bindPhone(phone, codeValue)
      } else {
        await loginWithPhone(phone, codeValue)
      }
      done('手机号绑定成功')
    } catch (e) {
      // 后端 message 直接透出（验证码错误/已使用/手机号已被占用等）
      toast.error((e as Error).message || '绑定失败')
    } finally {
      setBusy('')
    }
  }

  async function onGuest() {
    setBusy('guest')
    try {
      await loginAsGuest()
      done('已进入游客模式')
    } catch (e) {
      toast.error((e as Error).message || '进入失败')
    } finally {
      setBusy('')
    }
  }

  return (
    <View className="min-h-screen px-6 pb-10 pt-14">
      <View className="mb-10">
        <View className="text-[26px] font-semibold tracking-tight text-foreground">
          {bindMode ? '绑定手机号' : '欢迎来到两小只摄影'}
        </View>
        <View className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
          {bindMode
            ? '绑定后用于接收档期通知，只用在预约沟通上'
            : '微信登录后，历史订单会按手机号自动归集到你的账号'}
        </View>
        {bindMode && user?.isGuest ? (
          <View className="mt-3 rounded-2xl bg-primary/10 px-4 py-3 text-[12px] leading-relaxed text-primary">
            当前是游客模式；绑定手机号后，你刚选好的套系、日期和时段会保留，回来就能直接提交预约。
          </View>
        ) : null}
      </View>

      {!bindMode ? (
        <>
          <Button variant="primary" size="lg" block loading={busy === 'wechat'} onClick={onWechat}>
            微信一键登录
          </Button>

          <View className="my-6 flex items-center gap-3">
            <View className="h-px flex-1 bg-border" />
            <View className="text-[12px] text-muted-foreground">或用手机号</View>
            <View className="h-px flex-1 bg-border" />
          </View>
        </>
      ) : null}

      <View className="flex flex-col gap-3">
        <Field
          label="手机号"
          type="number"
          value={phone}
          onChange={onPhoneInput}
          placeholder={canBindDirectly ? '输入要绑定的手机号' : '输入 11 位手机号'}
          maxlength={11}
          hint={
            canBindDirectly
              ? '当前账号已登录，短信验证后即可绑定到本账号'
              : !bindMode && phone.length === 11 && (countdown > 0 || sending)
                ? '已自动发送验证码'
                : bindMode && phone.length === 11 && countdown === 0
                  ? '点右侧「获取验证码」'
                  : undefined
          }
        />
        <View className="flex items-end gap-2">
          <View className="flex-1">
            <Field
              label="验证码"
              type="number"
              value={code}
              onChange={onCodeInput}
              placeholder="4-6 位验证码"
              maxlength={6}
              disabled={busy === 'phone'}
            />
          </View>
          <Button
            variant="default"
            size="md"
            disabled={countdown > 0 || sending || busy === 'phone' || !PHONE_RE.test(phone)}
            onClick={() => void sendCode(phone)}
            className="mb-4 w-[104px]"
          >
            {countdown > 0 ? `${countdown}s` : sending ? '发送中' : '获取验证码'}
          </Button>
        </View>
        {isDev ? (
          <View className="mb-3 -mt-3 text-right text-[12px] leading-relaxed text-muted-foreground">
            开发环境验证码 1234
          </View>
        ) : null}
        <Button
          variant="primary"
          size="md"
          block
          loading={busy === 'phone'}
          disabled={busy === 'phone'}
          onClick={bindMode ? onBindPhone : onPhoneLogin}
          className="mt-1"
        >
          {bindMode ? '绑定手机号' : '登录'}
        </Button>
      </View>

      <View className="mt-8 flex flex-col items-center gap-3">
        {bindMode ? (
          <View className="text-[12px] text-muted-foreground" onClick={goBack}>
            暂不绑定，回预约页
          </View>
        ) : (
          <View className="text-[12px] text-muted-foreground" onClick={onGuest}>
            {busy === 'guest' ? '进入中…' : '先随便看看（游客模式）'}
          </View>
        )}
        <View className="px-5 text-center text-[12px] leading-relaxed text-muted-foreground/70">
          登录即表示同意《隐私政策》与《用户协议》，我们仅收集完成拍摄与交付所必需的信息。
        </View>
      </View>
    </View>
  )
}
