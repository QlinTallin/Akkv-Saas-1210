import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api'
import { useAuth } from '../auth'
import { Button, Field } from '../ui'

/**
 * 后台登录：手机号 + 验证码。
 * 开发环境（后端 DEV_LOGIN=1）点"发送验证码"会直接把 1234 填进来并登录，
 * 免得在服务器上还要配短信服务商。
 */
export default function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const sendCode = async () => {
    setError('')
    const valid = /^1[3-9]\d{9}$/.test(phone)
    if (!valid) {
      setError('手机号要 11 位')
      return
    }
    setBusy(true)
    try {
      const res = await api.sendCode(phone)
      if (res.devCode) {
        setCode(res.devCode)
        await doLogin(res.devCode)
      } else {
        setError('验证码已发送，请查收短信')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '发送失败')
    } finally {
      setBusy(false)
    }
  }

  const doLogin = async (useCode: string) => {
    try {
      await login(phone, useCode)
      navigate('/', { replace: true })
    } catch (e) {
      setError(e instanceof Error ? e.message : '登录失败')
    }
  }

  const submit = async () => {
    setError('')
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      setError('手机号要 11 位')
      return
    }
    if (code.length < 4) {
      setError('请填验证码')
      return
    }
    setBusy(true)
    await doLogin(code)
    setBusy(false)
  }

  return (
    <div className="login-wrap">
      <form
        className="login-card"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <h1 className="login-title">工作室后台</h1>
        <p className="login-sub">店长与摄影师用同一个入口，权限不同看到的东西不同。</p>

        <Field label="手机号" value={phone} onChange={setPhone} placeholder="11 位手机号" />
        <Field label="验证码" value={code} onChange={setCode} placeholder="开发环境会自动填 1234" />
        {error ? <p className="error-text">{error}</p> : null}

        <Button type="submit" variant="primary" loading={busy}>
          登录
        </Button>
        <Button variant="ghost" onClick={() => void sendCode()}>
          发送验证码
        </Button>
      </form>
    </div>
  )
}
