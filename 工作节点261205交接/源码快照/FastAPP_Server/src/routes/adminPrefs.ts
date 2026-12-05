/**
 * 个人偏好：视图模式、核算口径、看板布局。
 *
 * 规则：只存 JSON，服务端不理解内容。
 * 为什么不在服务端定义 schema：偏好会长（以后还有主题、快捷动作、默认筛选），
 * 每加一个就让前后端各改一次，成本大于收益。校验只做"必须是对象、不能太大"。
 */
import { Router } from 'express'
import { z } from 'zod'
import { requireMerchant } from '../auth'
import { one, exec } from '../db'
import { ApiError, h, ok } from '../http'

export const adminPrefsRouter = Router()

const BODY = z.object({
  payload: z.record(z.string(), z.unknown()),
})

adminPrefsRouter.get(
  '/prefs',
  requireMerchant,
  h(async (req, res) => {
    const row = await one<{ payload: unknown }>('SELECT payload FROM user_prefs WHERE user_id = ?', [
      req.user!.id,
    ])
    const payload = row?.payload ?? {}
    ok(res, {
      payload: typeof payload === 'string' ? JSON.parse(payload) : payload,
    })
  }),
)

adminPrefsRouter.put(
  '/prefs',
  requireMerchant,
  h(async (req, res) => {
    const b = BODY.parse(req.body)
    const json = JSON.stringify(b.payload)
    if (json.length > 20000) throw ApiError.badRequest('偏好太大（上限 20KB）', 'PREFS_TOO_LARGE')
    await exec(
      'INSERT INTO user_prefs (user_id, payload) VALUES (?, ?) ON DUPLICATE KEY UPDATE payload = VALUES(payload)',
      [req.user!.id, json],
    )
    ok(res, { ok: true })
  }),
)
