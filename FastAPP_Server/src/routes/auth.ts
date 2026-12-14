import { Router } from 'express'
import { z } from 'zod'
import { requireAuth, signToken, type AuthUser } from '../auth'
import { config } from '../config'
import { exec, one, query } from '../db'
import { ApiError, h, ok } from '../http'
import { newId, newSmsCode } from '../lib/id'
import { jscode2session } from '../lib/wechat'
import { toDateTimeStr, cnNow } from '../lib/time'
import { FixedWindowLimiter, clientIp } from '../lib/rateLimit'
import { verifyPassword } from '../lib/password'
import {
  PHONE_CODE_LOCK_MINUTES,
  checkPhoneCode,
  phoneCodeError,
  type PhoneCodeRow,
} from '../lib/phoneCode'

export const authRouter = Router()

const PHONE_RE = /^1[3-9]\d{9}$/

/** 取验证码时顺带把 DB 侧的 locked / expired 算成布尔，避免 JS 解析 DATETIME 时区 */
const PHONE_CODE_SELECT = `SELECT code, attempts,
  (locked_until IS NOT NULL AND locked_until > NOW(3)) AS locked,
  (expires_at <= NOW(3)) AS expired
  FROM phone_codes WHERE phone = ? LIMIT 1`

/**
 * 校验短信验证码（绑定手机号 / 手机号登录共用）。
 *
 * 规则（审计第三轮第 1 条）：5 分钟有效、一次性、连续错 5 次锁 10 分钟。
 * 错误码按老前端契约给 400：CODE_NOT_SENT / CODE_EXPIRED / CODE_WRONG / TOO_MANY_ATTEMPTS；
 * 一次性由调用方在成功路径 DELETE 掉验证码（这里只校验，不消费）。
 */
async function assertPhoneCode(phone: string, code: string): Promise<void> {
  const row = await one<PhoneCodeRow>(PHONE_CODE_SELECT, [phone])
  const verdict = checkPhoneCode(row, code)
  if (verdict.kind === 'ok') return
  if (verdict.kind === 'wrong') {
    const lockedUntil = verdict.lock
      ? toDateTimeStr(new Date(cnNow().getTime() + PHONE_CODE_LOCK_MINUTES * 60_000))
      : null
    await exec('UPDATE phone_codes SET attempts = ?, locked_until = ? WHERE phone = ?', [
      verdict.attempts,
      lockedUntil,
      phone,
    ])
  }
  throw phoneCodeError(verdict)
}

interface UserRow {
  id: string
  openid: string | null
  nickname: string
  avatar_url: string | null
  phone: string | null
  role: 'admin' | 'photographer' | 'customer'
  photographer: string | null
  is_guest: number
  disabled: number
  /** 收件邮箱：摄影师用来收新订单通知（桌面端设置页/手机端「我的收件邮箱」维护） */
  email: string | null
  /** 登录密码哈希（scrypt$salt$hash）；NULL = 还没设置过密码 */
  password_hash: string | null
}

export function toUser(r: UserRow) {
  return {
    id: r.id,
    nickname: r.nickname || '微信用户',
    ...(r.avatar_url ? { avatarUrl: r.avatar_url } : {}),
    role: r.role,
    ...(r.photographer ? { photographer: r.photographer } : {}),
    ...(r.phone ? { phone: r.phone } : {}),
    ...(r.email ? { email: r.email } : {}),
    ...(r.is_guest ? { isGuest: true } : {}),
    // 前端「设置/修改登录密码」靠它决定弹两个还是三个输入框
    hasPassword: Boolean(r.password_hash),
  }
}

function toAuth(user: UserRow) {
  const auth: AuthUser = {
    id: user.id,
    role: user.role,
    photographer: user.photographer,
    phone: user.phone,
    isGuest: Boolean(user.is_guest),
  }
  return { token: signToken(auth), user: toUser(user) }
}

export async function findById(id: string): Promise<UserRow | null> {
  return one<UserRow>(
    'SELECT id, openid, nickname, avatar_url, phone, role, photographer, is_guest, disabled, email, password_hash FROM users WHERE id = ? LIMIT 1',
    [id],
  )
}

// ------------------------------------------------------------
// 微信登录：POST /api/auth/wechat-login { code }
// ------------------------------------------------------------
const wechatSchema = z.object({ code: z.string().min(1), nickname: z.string().max(64).optional() })


/** 该账号是不是补录时建的占位账号 */
async function isPlaceholder(userId: string): Promise<boolean> {
  const row = await one<{ v: number }>('SELECT is_placeholder AS v FROM users WHERE id = ? LIMIT 1', [userId])
  return Number(row?.v ?? 0) === 1
}

/**
 * 同一手机号可能因为补录产生多个占位账号。
 * 客户正式登录后，把这些账号的订单全部挪到当前账号，再删掉空壳。
 */
async function absorbSamePhoneUsers(phone: string, keeperId: string): Promise<void> {
  const dups = await query<{ id: string }>(
    'SELECT id FROM users WHERE phone = ? AND id <> ? AND role = \'customer\'',
    [phone, keeperId],
  )
  for (const d of dups) {
    await exec('UPDATE orders SET user_id = ? WHERE user_id = ?', [keeperId, d.id])
    await exec('DELETE FROM users WHERE id = ? AND is_placeholder = 1', [d.id])
  }
}

authRouter.post(
  '/wechat-login',
  h(async (req, res) => {
    const { code, nickname } = wechatSchema.parse(req.body)

    // 没配 AppSecret 时，只有开发模式可以用假 code 走通流程（内网联调用）
    let openid: string
    if (!config.wechat.appSecret) {
      if (!config.devLogin) {
        throw ApiError.badRequest('服务端未配置微信登录参数', 'WX_NOT_CONFIGURED')
      }
      // 开发环境没有 AppSecret：`wx.login` 每次给的 code 都不同，
      // 如果拿 code 当 openid，每次「退出再进」都会新建一个账号，历史订单就丢了。
      // 所以 dev 下用固定 openid；想模拟多个用户时，传 `x-dev-openid` 头即可。
      const devOpenid = String(req.header('x-dev-openid') || '').trim()
      openid = devOpenid ? `dev-${devOpenid.slice(0, 24)}` : 'dev-fixed-user'
    } else {
      const session = await jscode2session(code)
      openid = session.openid
    }

    let user = await one<UserRow>(
      'SELECT id, openid, nickname, avatar_url, phone, role, photographer, is_guest, disabled, email, password_hash FROM users WHERE openid = ? LIMIT 1',
      [openid],
    )
    if (!user) {
      // 老用户迁移：同一个 openid 的历史订单会自动挂到这个新账号上（订单表按 user_id 存，迁移脚本负责回填）
      const id = newId()
      await exec(
        'INSERT INTO users (id, openid, nickname, role) VALUES (?, ?, ?, ?)',
        [id, openid, nickname ?? '微信用户', 'customer'],
      )
      user = await findById(id)
      if (!user) throw new ApiError(500, '创建用户失败', 'CREATE_USER_FAILED')
    }
    // 停用账号不允许重新登录：否则 30 天令牌 + 重新登录等于停用无效
    if (user.disabled) throw ApiError.forbidden('这个账号已停用，请联系店长', 'ACCOUNT_DISABLED')
    ok(res, toAuth(user))
  }),
)

// ------------------------------------------------------------
// 手机验证码：POST /api/auth/phone-code { phone }
// ------------------------------------------------------------
authRouter.post(
  '/phone-code',
  h(async (req, res) => {
    const { phone } = z.object({ phone: z.string() }).parse(req.body)
    if (!PHONE_RE.test(phone)) throw ApiError.badRequest('手机号格式不正确', 'BAD_PHONE')

    // 锁定期内不发新码：否则「错 5 次锁 10 分钟」可以靠重新获取验证码绕过
    const state = await one<{ locked: number }>(
      'SELECT (locked_until IS NOT NULL AND locked_until > NOW(3)) AS locked FROM phone_codes WHERE phone = ? LIMIT 1',
      [phone],
    )
    if (state && Number(state.locked) === 1) {
      throw ApiError.badRequest('验证码连续输错太多次，请 10 分钟后再试', 'TOO_MANY_ATTEMPTS')
    }

    const recent = await one<{ created_at: string }>(
      'SELECT created_at FROM phone_codes WHERE phone = ? LIMIT 1',
      [phone],
    )
    if (recent) {
      const elapsed = Date.now() - new Date(recent.created_at.replace(' ', 'T') + '+08:00').getTime()
      if (elapsed < 55_000) throw ApiError.badRequest('验证码已发送，请稍后再试', 'CODE_TOO_FREQUENT')
    }

    const code = config.devLogin ? (process.env.DEV_SMS_CODE ?? '1234') : newSmsCode()
    const expires = new Date(cnNow().getTime() + 5 * 60 * 1000)
    await exec(
      `INSERT INTO phone_codes (phone, code, expires_at, attempts, locked_until, created_at)
       VALUES (?, ?, ?, 0, NULL, ?)
       ON DUPLICATE KEY UPDATE code = VALUES(code), expires_at = VALUES(expires_at), attempts = 0, locked_until = NULL, created_at = VALUES(created_at)`,
      [phone, code, toDateTimeStr(expires), toDateTimeStr(cnNow())],
    )

    // TODO（上线前）：这里接真实短信服务商。当前只打日志。
    console.log(`[sms] ${phone} -> ${code}`)

    ok(res, {
      sent: true,
      ...(config.devLogin ? { devCode: code } : {}),
    })
  }),
)

// ------------------------------------------------------------
// 手机号登录：POST /api/auth/phone-login { phone, code }
// ------------------------------------------------------------
authRouter.post(
  '/phone-login',
  h(async (req, res) => {
    const { phone, code } = z.object({ phone: z.string(), code: z.string() }).parse(req.body)
    if (!PHONE_RE.test(phone)) throw ApiError.badRequest('手机号格式不正确', 'BAD_PHONE')

    // 验证码校验统一走 assertPhoneCode：5 分钟有效 / 错 5 次锁 10 分钟
    await assertPhoneCode(phone, code)
    // 一次性：成功即作废，同一个码不能用第二次
    await exec('DELETE FROM phone_codes WHERE phone = ?', [phone])

    let user = await one<UserRow>(
      'SELECT id, openid, nickname, avatar_url, phone, role, photographer, is_guest, disabled, email, password_hash FROM users WHERE phone = ? ORDER BY created_at LIMIT 1',
      [phone],
    )
    if (!user) {
      const id = newId()
      await exec('INSERT INTO users (id, nickname, phone, role) VALUES (?, ?, ?, ?)', [
        id,
        `客户${phone.slice(-4)}`,
        phone,
        'customer',
      ])
      user = await findById(id)
      if (!user) throw new ApiError(500, '创建用户失败', 'CREATE_USER_FAILED')
    }
    // 停用账号禁止登录（短信验证码是对的也不行）
    if (user.disabled) throw ApiError.forbidden('这个账号已停用，请联系店长', 'ACCOUNT_DISABLED')
    ok(res, toAuth(user))
  }),
)

// ------------------------------------------------------------
// 手机号 + 密码登录：POST /api/auth/phone-password { phone, password }
//
// 与验证码登录并存：验证码还是主路径，密码适合老板/员工记住密码后少收短信。
// 安全策略（用户 2026-12-06 要求）：
//   - 手机号不存在 / 没设过密码 / 密码不对，一律 401 BAD_CREDENTIALS，不暴露账号是否存在
//   - 同一手机号连续失败 5 次锁 10 分钟（内存即可；重启后清零，够用）
//     · 锁定期内返回 429 TOO_MANY_ATTEMPTS（区别于密码错，失败次数不再累计）
//   - 成功一次即清空失败计数
// ------------------------------------------------------------
const MAX_PASSWORD_FAILS = 5
const PASSWORD_LOCK_MS = 10 * 60_000

interface PasswordFailState {
  /** 连续失败次数 */
  fails: number
  /** 锁到什么时候（毫秒时间戳）；0 = 没锁 */
  lockedUntil: number
}

/** key = 手机号；进程内 Map，不上库（多实例部署时各算各的，够商家后台用） */
const passwordFails = new Map<string, PasswordFailState>()

function passwordLocked(phone: string): boolean {
  const st = passwordFails.get(phone)
  if (!st || !st.lockedUntil) return false
  if (st.lockedUntil > Date.now()) return true
  // 锁过期，重新开始计数
  passwordFails.delete(phone)
  return false
}

function markPasswordFail(phone: string): void {
  const st = passwordFails.get(phone) ?? { fails: 0, lockedUntil: 0 }
  st.fails += 1
  if (st.fails >= MAX_PASSWORD_FAILS) {
    st.fails = 0
    st.lockedUntil = Date.now() + PASSWORD_LOCK_MS
  }
  passwordFails.set(phone, st)
}

authRouter.post(
  '/phone-password',
  h(async (req, res) => {
    const { phone, password } = z.object({ phone: z.string(), password: z.string() }).parse(req.body)
    if (!PHONE_RE.test(phone)) throw ApiError.badRequest('手机号格式不正确', 'BAD_PHONE')
    if (passwordLocked(phone)) {
      throw new ApiError(429, '密码错误次数过多，请 10 分钟后再试', 'TOO_MANY_ATTEMPTS')
    }

    // 同一手机号可能有多个账号（补录占位），与验证码登录一致：优先最早创建的那个
    const user = await one<UserRow>(
      'SELECT id, openid, nickname, avatar_url, phone, role, photographer, is_guest, disabled, email, password_hash FROM users WHERE phone = ? ORDER BY created_at LIMIT 1',
      [phone],
    )
    // 账号不存在 / 没设过密码 / 密码错误：对外同一句 401，避免撞库探测手机号
    if (!user || !verifyPassword(password, user.password_hash)) {
      markPasswordFail(phone)
      throw ApiError.unauthorized('手机号或密码不正确', 'BAD_CREDENTIALS')
    }
    passwordFails.delete(phone)
    // 停用账号禁止登录（密码对也不行）
    if (user.disabled) throw ApiError.forbidden('这个账号已停用，请联系店长', 'ACCOUNT_DISABLED')
    ok(res, toAuth(user))
  }),
)

// ------------------------------------------------------------
// 游客登录：POST /api/auth/guest
// 只用于"先看看"：游客能浏览套系/客片/排期，但下单、上传、看自己的
// 订单都会被 requirePhoneBound 拦下（403 LOGIN_REQUIRED），引导绑手机号。
// 同时按 IP 限流，避免被脚本无限建游客账号撑爆 users 表。
// ------------------------------------------------------------
const guestLoginLimiter = new FixedWindowLimiter(5, 60 * 60_000)

authRouter.post(
  '/guest',
  h(async (req, res) => {
    if (!guestLoginLimiter.take(`guest:${clientIp(req)}`)) {
      throw new ApiError(429, '游客登录太频繁，请稍后再试', 'TOO_MANY_GUESTS')
    }
    const nickname = String((req.body as { nickname?: string })?.nickname ?? '').slice(0, 20) || '游客'
    const id = newId()
    await exec('INSERT INTO users (id, nickname, role, is_guest) VALUES (?, ?, ?, 1)', [id, nickname, 'customer'])
    const user = await findById(id)
    if (!user) throw new ApiError(500, '创建游客失败', 'CREATE_GUEST_FAILED')
    ok(res, toAuth(user))
  }),
)

// ------------------------------------------------------------
// 当前用户：GET /api/auth/me
// ------------------------------------------------------------
authRouter.get(
  '/me',
  requireAuth,
  h(async (req, res) => {
    const user = await findById(req.user!.id)
    if (!user) throw ApiError.unauthorized('用户不存在', 'USER_NOT_FOUND')
    ok(res, toUser(user))
  }),
)

// ------------------------------------------------------------
// 绑定手机号：POST /api/bind-phone { phone, code }
// 游客/微信用户把手机号补上，之后用手机号也能登录同一账号
//
// 审计第三轮第 1 条：以前只要登录态就接受任意 phone，可以把别人的未占用号码
// 绑到自己账号（账号劫持的入口）。现在必须带短信验证码，且：
//   - 验证码 5 分钟有效、一次性、错 5 次锁 10 分钟（与手机号登录共用一套规则）
//   - 目标号码已属于别人 → 409 PHONE_TAKEN
//   - 绑定成功只改 users.phone / is_guest，不动令牌、密码、权限等其它东西
//
// 注意：这条按契约挂在 /api 下（不是 /api/auth），因为小程序端
// `EP.bindPhone` 就是 '/api/bind-phone'。挂在 /api/auth 下会 404。
// ------------------------------------------------------------
export const bindPhoneRouter = Router()

bindPhoneRouter.post(
  '/bind-phone',
  requireAuth,
  h(async (req, res) => {
    const { phone, code } = z
      .object({ phone: z.string(), code: z.string().trim().min(1).max(10) })
      .parse(req.body)
    if (!PHONE_RE.test(phone)) throw ApiError.badRequest('手机号格式不正确', 'BAD_PHONE')

    // 先验码：码不对直接 400（错误次数在 assertPhoneCode 里累计/上锁）
    await assertPhoneCode(phone, code)

    const owner = await query<{ id: string }>(
      'SELECT id FROM users WHERE phone = ? AND id <> ?',
      [phone, req.user!.id],
    )
    if (owner.length) throw ApiError.conflict('该手机号已绑定其它账号', 'PHONE_TAKEN')

    // 一次性消费：DELETE 带 code 条件，并发下只有一个人能成功；被别人先用掉 → 400
    const consumed = await exec('DELETE FROM phone_codes WHERE phone = ? AND code = ?', [phone, code])
    if (!consumed.affectedRows) {
      throw ApiError.badRequest('验证码已使用，请重新获取', 'CODE_USED')
    }

    await exec('UPDATE users SET phone = ?, is_guest = 0 WHERE id = ?', [phone, req.user!.id])
    const user = await findById(req.user!.id)
    ok(res, {
      id: user!.id,
      nickname: user!.nickname,
      role: user!.role,
      phone: user!.phone ?? undefined,
    })
  }),
)
