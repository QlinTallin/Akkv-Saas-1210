import fs from 'node:fs'
import path from 'node:path'
import { Router, type Response } from 'express'
import { requireAuth, requireMerchant } from '../auth'
import { h, ok } from '../http'
import { merchantTokenOk } from '../lib/preview'
import { consumePreviewCode, issuePreviewCode, issuePreviewSession } from '../lib/previewCode'

export const previewRouter = Router()

function sendCodeError(res: Response, message: string): void {
  res.status(401).json({ error: { code: 'BAD_TOKEN', message } })
}

/**
 * POST /api/preview/session
 *
 * 后台（带 Authorization: Bearer <admin token>）先换一个 5 分钟、用一次
 * 就作废的随机 code，再把 iframe 指向 `/api/preview/page?code=...`。
 * 这样 URL / nginx 日志里只出现 code，不会出现 30 天的后台 JWT。
 */
previewRouter.post(
  '/session',
  requireAuth,
  requireMerchant,
  h(async (req, res) => {
    const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '')
    const code = issuePreviewCode(token)
    ok(res, {
      code,
      expiresIn: 300,
      url: `/api/preview/page?code=${encodeURIComponent(code)}`,
    })
  }),
)

/**
 * GET /api/preview/page?code=<一次性 code>
 *
 * 把 H5 预览包原样吐出来，但在 </head> 前注入一小段脚本：
 * 给页面里所有 fetch/XHR 请求加上 `x-preview-token` 头。
 *
 * 注：注入的是从 code 换来的**页面会话码**（30 分钟、可重复用），不是
 * 后台 JWT —— 页面源码被截图/分享也不会泄露长期令牌。
 */
previewRouter.get('/page', (req, res) => {
  const file = path.join(process.cwd(), 'public', 'preview', 'index.html')
  if (!fs.existsSync(file)) {
    res.status(404).json({ error: { code: 'NO_PREVIEW', message: '服务端还没有 H5 预览包' } })
    return
  }

  // 新流程：一次性 code 换令牌，用后即焚
  const code = String(req.query.code ?? '')
  let token = code ? consumePreviewCode(code) : null
  // 兼容老 console：仍然接受 ?token=<JWT>。
  // TODO(remove-legacy-preview-token)：后台 console 已改成先换一次性 code（Content.tsx），
  // 确认线上没有老版本后再删掉下面这个分支，只保留 ?code= 一种入口。
  if (!token) {
    const legacy = String(req.query.token ?? '')
    if (legacy && merchantTokenOk(legacy)) token = legacy
  }
  if (!token || !merchantTokenOk(token)) {
    sendCodeError(res, '预览码无效或已过期，请回后台重新点「预览」')
    return
  }

  const pageCredential = issuePreviewSession(token)
  let html = fs.readFileSync(file, 'utf8')
  const inject = `<script>(function(){
var T=${JSON.stringify(pageCredential)};
var of=window.fetch;
if(of){window.fetch=function(u,o){o=o||{};try{var h=new Headers(o.headers||{});h.set('x-preview-token',T);o.headers=h;}catch(e){}return of.call(this,u,o);};}
var OX=XMLHttpRequest.prototype.open, OS=XMLHttpRequest.prototype.send;
XMLHttpRequest.prototype.open=function(){OX.apply(this,arguments);this.__qtna=T;return this;};
XMLHttpRequest.prototype.send=function(){try{this.setRequestHeader('x-preview-token',T);}catch(e){}return OS.apply(this,arguments);};
})();</script>`
  html = html.includes('</head>') ? html.replace('</head>', `${inject}</head>`) : `${inject}${html}`

  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.send(html)
})

/**
 * 老入口：种 cookie 后跳转到 H5 首页（同源部署时仍可用）。
 * cookie 里也换成 30 分钟会话码，不再是 30 天 JWT；支持 ?code= 与 ?token= 两种。
 */
previewRouter.get('/session', (req, res) => {
  const code = String(req.query.code ?? '')
  let token = code ? consumePreviewCode(code) : null
  if (!token) {
    const legacy = String(req.query.token ?? '')
    if (legacy && merchantTokenOk(legacy)) token = legacy
  }
  if (!token || !merchantTokenOk(token)) {
    sendCodeError(res, '预览码无效或已过期，请回后台重新点「预览」')
    return
  }
  res.cookie('qtna_preview', issuePreviewSession(token), {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 60 * 60 * 1000,
    path: '/',
  })
  res.setHeader('Cache-Control', 'no-store')
  res.redirect(302, `/static/preview/index.html?k=${Date.now()}`)
})

previewRouter.get('/exit', (_req, res) => {
  res.clearCookie('qtna_preview', { path: '/' })
  res.redirect(302, '/static/preview/index.html')
})
