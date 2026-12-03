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

/**
 * 登录 —— 三条路径，对应后端的三个接口。
 * 微信登录是主路径：后端拿 code 换 openid，再用 openid 找回历史订单。
 *
 * 手机号输入满 11 位就自动发码：本地 mock 会把验证码带回来直接登录，
 * 真实后端则只发短信、等用户填 —— 避免"填完 11 位后卡在这一屏不知道下一步点哪"。
 */
export default function LoginPage() {
  const { loginWithWechat, loginWithPhone, loginAsGuest } = useAuth()
  const [phone, setPhone] = useState('')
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

  async function doPhoneLogin(phoneArg: string, codeArg: string) {
    setBusy('phone')
    try {
      await loginWithPhone(phoneArg, codeArg)
      done('登录成功')
      return true
    } catch (e) {
      toast.error((e as Error).message || '登录失败')
      return false
    } finally {
      setBusy('')
    }
  }

  /** 发码；mock 会把 devCode 带回来，顺手填入并直接登录 */
  async function sendCode(phoneArg: string): Promise<void> {
    setSending(true)
    try {
      const res = await api.sendPhoneCode(phoneArg)
      setCountdown(60)
      if (res.devCode) {
        setCode(res.devCode)
        await doPhoneLogin(phoneArg, res.devCode)
      } else {
        toast.success('验证码已发送')
      }
    } catch (e) {
      toast.error((e as Error).message || '发送失败')
    } finally {
      setSending(false)
    }
  }

  function onPhoneInput(raw: string) {
    const next = raw.replace(/\D/g, '').slice(0, 11)
    setPhone(next)
    if (next.length === 11 && countdown === 0 && !sending && !busy) {
      void sendCode(next)
    }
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
    if (code.trim().length < 4) {
      toast.error('请输入验证码')
      return
    }
    await doPhoneLogin(phone, code.trim())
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
        <View className="text-[26px] font-semibold tracking-tight text-foreground">欢迎来到两小只摄影</View>
        <View className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
          微信登录后，历史订单会按手机号自动归集到你的账号
        </View>
      </View>

      <Button variant="primary" size="lg" block loading={busy === 'wechat'} onClick={onWechat}>
        微信一键登录
      </Button>

      <View className="my-6 flex items-center gap-3">
        <View className="h-px flex-1 bg-border" />
        <View className="text-[12px] text-muted-foreground">或用手机号</View>
        <View className="h-px flex-1 bg-border" />
      </View>

      <View className="flex flex-col gap-3">
        <Field
          label="手机号"
          type="number"
          value={phone}
          onChange={onPhoneInput}
          placeholder="输入 11 位手机号，自动获取验证码"
          maxlength={11}
          hint={phone.length === 11 ? '已自动发送验证码' : undefined}
        />
        <View className="flex items-end gap-2">
          <View className="flex-1">
            <Field
              label="验证码"
              type="number"
              value={code}
              onChange={setCode}
              placeholder="4 位验证码"
              maxlength={6}
            />
          </View>
          <Button
            variant="default"
            size="md"
            disabled={countdown > 0 || sending || !PHONE_RE.test(phone)}
            onClick={() => void sendCode(phone)}
            className="mb-4 w-[104px]"
          >
            {countdown > 0 ? `${countdown}s` : sending ? '发送中' : '获取验证码'}
          </Button>
        </View>
        <Button
          variant="primary"
          size="md"
          block
          loading={busy === 'phone'}
          onClick={onPhoneLogin}
          className="mt-1"
        >
          登录
        </Button>
      </View>

      <View className="mt-8 flex flex-col items-center gap-3">
        <View className="text-[12px] text-muted-foreground" onClick={onGuest}>
          {busy === 'guest' ? '进入中…' : '先随便看看（游客模式）'}
        </View>
        <View className="px-5 text-center text-[12px] leading-relaxed text-muted-foreground/70">
          登录即表示同意《隐私政策》与《用户协议》，我们仅收集完成拍摄与交付所必需的信息。
        </View>
      </View>
    </View>
  )
}
