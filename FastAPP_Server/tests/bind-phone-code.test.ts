import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import { errorHandler } from '../src/http'
import { installFakeDb } from './support/fakeDb'

/**
 * 审计第三轮第 1 条：绑定手机号必须校验验证码。
 *
 * 修复前 POST /api/bind-phone 只要登录态就接受任意 phone —— 知道别人手机号（还没被
 * 占用）就能把号码绑到自己账号，之后用手机号验证码登录就接管了这条身份线。
 *
 * 这里不连 MySQL：用 tests/support/fakeDb 把 src/db 替换成内存假库，然后 require
 * 真实路由（src/routes/auth）跑 HTTP，验证的是路由真实行为而不是 mock：
 *   无码 400 / 错码 400 / 过期 400 / 已占用 409 / 正确 200 且 users.phone 更新 /
 *   同码第二次 400（一次性）/ 错 5 次锁 10 分钟（锁定期内正确码也 400）
 */

type PhoneCodeState = {
  code: string
  attempts: number
  /** 毫秒时间戳 */
  expires_at: number
  /** 毫秒时间戳；null = 未锁 */
  locked_until: number | null
  created_at: string
  createdMs: number
}

const TARGET = '13900000001'
const TAKEN = '13900000002'
const CODE = '1234'

const initialState = {
  users: {
    u1: {
      id: 'u1',
      openid: null,
      nickname: '游客',
      avatar_url: null,
      phone: null as string | null,
      role: 'customer',
      photographer: null,
      is_guest: 1,
      disabled: 0,
      email: null,
      password_hash: null,
      title: null,
      permissions: null,
      created_at: '2026-01-01 00:00:00',
    },
    u2: {
      id: 'u2',
      openid: null,
      nickname: '占号的人',
      avatar_url: null,
      phone: TAKEN as string | null,
      role: 'customer',
      photographer: null,
      is_guest: 0,
      disabled: 0,
      email: null,
      password_hash: null,
      title: null,
      permissions: null,
      created_at: '2026-01-02 00:00:00',
    },
  },
  phone_codes: {} as Record<string, PhoneCodeState>,
}

async function listen(app: ReturnType<typeof express>): Promise<{ base: string; close: () => Promise<void> }> {
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  const addr = server.address() as { port: number }
  return {
    base: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

function dateStr(ms: number): string {
  const d = new Date(ms + 8 * 60 * 60 * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(
    d.getUTCMinutes(),
  )}:${pad(d.getUTCSeconds())}`
}

function parseDateStr(s: unknown): number {
  if (typeof s !== 'string' || !s) return 0
  return Date.parse(`${s.replace(' ', 'T')}+08:00`)
}

test('bind-phone：必须带短信验证码，且 5 分钟/一次性/5 次锁定（审计第 1 条）', async (t) => {
  // 先装假库，再 require 路由：路由模块加载时拿到的 src/db 就是假的
  const db = installFakeDb(initialState)
  const now = () => Date.now()
  const codeRow = (phone: string): PhoneCodeState | undefined => db.state.phone_codes[phone] as PhoneCodeState | undefined

  // --- 用户 / 验证码相关 SQL ---
  db.on(/FROM users WHERE id = \?/, (_sql, params) => {
    const u = db.state.users[params[0] as string]
    return u ? [u] : []
  })
  db.on(/FROM users WHERE phone = \? AND id <> \?/, (_sql, params) => {
    const [phone, exceptId] = params as string[]
    const hit = Object.values(db.state.users as Record<string, any>).find((u) => u.phone === phone && u.id !== exceptId)
    return hit ? [{ id: hit.id }] : []
  })
  db.on(/SELECT code, attempts/, (_sql, params) => {
    const row = codeRow(params[0] as string)
    if (!row) return []
    return [
      {
        code: row.code,
        attempts: row.attempts,
        locked: row.locked_until !== null && row.locked_until > now() ? 1 : 0,
        expired: row.expires_at <= now() ? 1 : 0,
      },
    ]
  })
  db.on(/SELECT \(locked_until IS NOT NULL AND locked_until > NOW/, (_sql, params) => {
    const row = codeRow(params[0] as string)
    return row ? [{ locked: row.locked_until !== null && row.locked_until > now() ? 1 : 0 }] : []
  })
  db.on(/UPDATE phone_codes SET attempts = \?, locked_until = \? WHERE phone = \?/, (_sql, params) => {
    const row = codeRow(params[2] as string)
    if (!row) return { affectedRows: 0 }
    row.attempts = Number(params[0])
    row.locked_until = params[1] ? parseDateStr(params[1]) : null
    return { affectedRows: 1 }
  })
  db.on(/DELETE FROM phone_codes WHERE phone = \? AND code = \?/, (_sql, params) => {
    const phone = params[0] as string
    const row = codeRow(phone)
    if (!row || row.code !== params[1]) return { affectedRows: 0 }
    delete db.state.phone_codes[phone]
    return { affectedRows: 1 }
  })
  db.on(/UPDATE users SET phone = \?, is_guest = 0 WHERE id = \?/, (_sql, params) => {
    const u = db.state.users[params[1] as string]
    if (!u) return { affectedRows: 0 }
    u.phone = params[0] as string
    u.is_guest = 0
    return { affectedRows: 1 }
  })

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { authRouter, bindPhoneRouter } = require('../src/routes/auth') as typeof import('../src/routes/auth')
  const { signToken } = require('../src/auth') as typeof import('../src/auth')

  const app = express()
  app.use(express.json())
  app.use('/api/auth', authRouter)
  app.use('/api', bindPhoneRouter)
  app.use(errorHandler)
  const srv = await listen(app)

  const token = signToken({ id: 'u1', role: 'customer', photographer: null, phone: null, isGuest: true })
  const call = async (body: unknown, bearer = token) => {
    const res = await fetch(`${srv.base}/api/bind-phone`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer}` },
      body: JSON.stringify(body),
    })
    const json = (await res.json().catch(() => null)) as { data?: Record<string, unknown>; code?: string } | null
    return { status: res.status, json }
  }
  const reset = () => {
    db.state.phone_codes = {}
    db.state.users.u1.phone = null
    db.state.users.u1.is_guest = 1
  }
  const seed = (phone: string, over: Partial<PhoneCodeState> = {}) => {
    db.state.phone_codes[phone] = {
      code: CODE,
      attempts: 0,
      expires_at: now() + 5 * 60_000,
      locked_until: null,
      created_at: dateStr(now()),
      createdMs: now(),
      ...over,
    }
  }

  try {
    await t.test('无码 → 400（以前只有 phone 也能过）', async () => {
      reset()
      const r = await call({ phone: TARGET })
      assert.equal(r.status, 400)
      assert.equal(r.json?.code, 'BAD_REQUEST')
      assert.equal(db.state.users.u1.phone, null)
    })

    await t.test('错码 → 400 CODE_WRONG，且累计一次失败', async () => {
      reset()
      seed(TARGET)
      const r = await call({ phone: TARGET, code: '9999' })
      assert.equal(r.status, 400)
      assert.equal(r.json?.code, 'CODE_WRONG')
      assert.equal(codeRow(TARGET)?.attempts, 1)
      assert.equal(db.state.users.u1.phone, null)
    })

    await t.test('过期 → 400 CODE_EXPIRED（即使码本身是对的）', async () => {
      reset()
      seed(TARGET, { expires_at: now() - 1_000 })
      const r = await call({ phone: TARGET, code: CODE })
      assert.equal(r.status, 400)
      assert.equal(r.json?.code, 'CODE_EXPIRED')
      assert.equal(db.state.users.u1.phone, null)
    })

    await t.test('号码已属于别人 → 409 PHONE_TAKEN（码正确也不让绑）', async () => {
      reset()
      seed(TAKEN)
      const r = await call({ phone: TAKEN, code: CODE })
      assert.equal(r.status, 409)
      assert.equal(r.json?.code, 'PHONE_TAKEN')
      assert.equal(db.state.users.u1.phone, null)
    })

    await t.test('正确码 → 200 且 users.phone 更新、只动 phone/is_guest、验证码作废', async () => {
      reset()
      const before = structuredClone(db.state.users.u1)
      seed(TARGET)
      const r = await call({ phone: TARGET, code: CODE })
      assert.equal(r.status, 200)
      assert.equal((r.json?.data as Record<string, unknown>).phone, TARGET)
      assert.equal(db.state.users.u1.phone, TARGET)
      assert.equal(db.state.users.u1.is_guest, 0)
      // 「之外的东西不动」：昵称 / 角色 / 停用标记保持原样
      assert.equal(db.state.users.u1.nickname, before.nickname)
      assert.equal(db.state.users.u1.role, before.role)
      assert.equal(db.state.users.u1.disabled, before.disabled)
      assert.equal(codeRow(TARGET), undefined)
    })

    await t.test('同码第二次 → 400（一次性，已被成功绑定消费）', async () => {
      reset()
      seed(TARGET)
      const first = await call({ phone: TARGET, code: CODE })
      assert.equal(first.status, 200)
      const second = await call({ phone: TARGET, code: CODE })
      assert.equal(second.status, 400)
      assert.equal(second.json?.code, 'CODE_NOT_SENT')
      // 第二次没有改坏已绑定的手机号
      assert.equal(db.state.users.u1.phone, TARGET)
    })

    await t.test('连续错 5 次 → 锁 10 分钟，锁定期内正确码也拒绝', async () => {
      reset()
      seed(TARGET)
      for (let i = 1; i <= 5; i += 1) {
        const r = await call({ phone: TARGET, code: '9999' })
        assert.equal(r.status, 400)
        assert.equal(r.json?.code, 'CODE_WRONG')
        assert.equal(codeRow(TARGET)?.attempts, i)
      }
      const lockedUntil = codeRow(TARGET)?.locked_until ?? 0
      const lockMinutes = (lockedUntil - now()) / 60_000
      assert.ok(lockMinutes > 9 && lockMinutes <= 10, `锁定应约 10 分钟，实际 ${lockMinutes}`)

      const correct = await call({ phone: TARGET, code: CODE })
      assert.equal(correct.status, 400)
      assert.equal(correct.json?.code, 'TOO_MANY_ATTEMPTS')
      assert.equal(db.state.users.u1.phone, null)
      // 锁定期内验证码不被消费，10 分钟后还能用
      assert.equal(codeRow(TARGET)?.code, CODE)
    })
  } finally {
    await srv.close()
  }
})
