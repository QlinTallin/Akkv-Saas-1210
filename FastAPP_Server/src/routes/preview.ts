import fs from 'node:fs'
import path from 'node:path'
import { Router } from 'express'
import { verifyToken } from '../auth'

export const previewRouter = Router()

/** 令牌必须属于商家侧；客户令牌不能拿来看草稿 */
function tokenOk(token: string): boolean {
  try {
    const p = verifyToken(token)
    return p.role === 'admin' || p.role === 'photographer'
  } catch {
    return false
  }
}

/**
 * GET /api/preview/page?token=<admin jwt>
 *
 * 把 H5 预览包原样吐出来，但在 </head> 前注入一小段脚本：
 * 给页面里所有 fetch/XHR 请求加上 `x-preview-token` 头。
 *
 * 这样做的原因：H5 包是小程序编译出来的，改不了它；而服务端 /api/site
 * 只要看到这个头，就用 content_drafts 覆盖线上内容 —— 预览才真的"改哪看哪"。
 * 不用 cookie 是因为 iframe 跨站时 SameSite=Lax 的 cookie 根本不会带上去。
 */
previewRouter.get('/page', (req, res) => {
  const token = String(req.query.token ?? '')
  const file = path.join(process.cwd(), 'public', 'preview', 'index.html')
  if (!fs.existsSync(file)) {
    res.status(404).json({ error: { code: 'NO_PREVIEW', message: '服务端还没有 H5 预览包' } })
    return
  }
  if (!tokenOk(token)) {
    res.status(401).json({ error: { code: 'BAD_TOKEN', message: '预览令牌无效，请重新登录后台' } })
    return
  }

  let html = fs.readFileSync(file, 'utf8')
  const inject = `<script>(function(){
var T=${JSON.stringify(token)};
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

/** 老入口：种 cookie 后跳转到 H5 首页（同源部署时仍可用） */
previewRouter.get('/session', (req, res) => {
  const token = String(req.query.token ?? '')
  if (!tokenOk(token)) {
    res.status(401).json({ error: { code: 'BAD_TOKEN', message: '预览令牌无效，请重新登录后台' } })
    return
  }
  res.cookie('qtna_preview', token, { httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 1000, path: '/' })
  res.setHeader('Cache-Control', 'no-store')
  res.redirect(302, `/static/preview/index.html?k=${Date.now()}`)
})

previewRouter.get('/exit', (_req, res) => {
  res.clearCookie('qtna_preview', { path: '/' })
  res.redirect(302, '/static/preview/index.html')
})
