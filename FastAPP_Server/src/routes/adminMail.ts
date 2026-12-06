/**
 * 邮件通知（SMTP 发件邮箱）配置接口 —— 桌面上配一次，全店共用。
 *
 *  - GET  /api/admin/mail-config        店长/摄影师都能看状态（摄影师只看，不给改）
 *  - PUT  /api/admin/mail-config        仅店长：保存配置；pass 传空串 = 保持原密码
 *  - POST /api/admin/mail-config/test   仅店长：用当前配置发一封测试邮件到 body.to
 *
 * 安全取舍：pass 在库里是明文（settings.mailConfig，内网自托管），但这里
 * 任何响应都不会回传明文，只回 hasPass: true/false。
 */
import { Router } from 'express'
import { z } from 'zod'
import { requireAdmin, requireAuth, requireMerchant } from '../auth'
import { h, ok } from '../http'
import {
  EMAIL_RE,
  loadMailConfig,
  normalizeMailConfig,
  saveMailConfig,
  sendTestMail,
  type MailConfig,
} from '../lib/mail'

export const adminMailRouter = Router()

adminMailRouter.use(requireAuth, requireMerchant)

/** 对外的配置视图：永不包含 pass 明文。 */
function publicView(cfg: MailConfig) {
  return {
    enabled: cfg.enabled,
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    user: cfg.user,
    from: cfg.from,
    fromName: cfg.fromName,
    hasPass: Boolean(cfg.pass),
  }
}

adminMailRouter.get(
  '/',
  h(async (_req, res) => {
    ok(res, publicView(await loadMailConfig()))
  }),
)

const SAVE_BODY = z.object({
  enabled: z.boolean(),
  host: z.string().trim().max(120, 'SMTP 主机太长了').default(''),
  port: z.number().int().min(1, '端口要在 1–65535').max(65535, '端口要在 1–65535'),
  secure: z.boolean(),
  user: z.string().trim().max(160, '账号太长了').default(''),
  /** 空字符串 = 保持上次保存的密码不变 */
  pass: z.string().max(200, '密码太长了').default(''),
  from: z
    .string()
    .trim()
    .max(160, '发件地址太长了')
    .refine((v) => v === '' || EMAIL_RE.test(v), '发件邮箱格式不正确')
    .default(''),
  fromName: z.string().trim().max(40, '发件人名称太长了').default(''),
})

adminMailRouter.put(
  '/',
  requireAdmin,
  h(async (req, res) => {
    const body = SAVE_BODY.parse(req.body ?? {})
    const current = await loadMailConfig()
    const next = normalizeMailConfig({
      ...current,
      ...body,
      // 空密码 = 不改；要清空密码只能整个配置停用（避免手滑把密码清掉）
      pass: body.pass === '' ? current.pass : body.pass,
    })
    // 发件地址留空时退回 SMTP 账号：多数邮箱服务商允许用登录账号当 From
    if (!next.from) next.from = next.user
    const saved = await saveMailConfig(next)
    ok(res, publicView(saved))
  }),
)

const TEST_BODY = z.object({
  to: z
    .string()
    .trim()
    .min(1, '填一个收件邮箱')
    .refine((v) => EMAIL_RE.test(v), '收件人邮箱格式不正确'),
})

adminMailRouter.post(
  '/test',
  requireAdmin,
  h(async (req, res) => {
    const { to } = TEST_BODY.parse(req.body ?? {})
    const cfg = await loadMailConfig()
    // 测试发信不受 enabled 开关影响：配置阶段 enabled=false 也要能验证 SMTP 通不通
    ok(res, await sendTestMail(cfg, to))
  }),
)
