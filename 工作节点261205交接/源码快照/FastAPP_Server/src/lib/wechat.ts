import { config } from '../config'
import { ApiError } from '../http'

export interface JsCodeSession {
  openid: string
  unionid?: string
  sessionKey?: string
}

/**
 * 微信小程序登录：code → openid。
 * 文档：https://developers.weixin.qq.com/miniprogram/dev/api-backend/open-api/login/auth.code2Session.html
 *
 * 注意：AppSecret 只能放在服务端（.env），永远不要写进小程序代码里。
 */
export async function jscode2session(code: string): Promise<JsCodeSession> {
  if (!config.wechat.appId || !config.wechat.appSecret) {
    throw ApiError.badRequest('服务端未配置 WX_APPID / WX_APPSECRET', 'WX_NOT_CONFIGURED')
  }
  const url =
    'https://api.weixin.qq.com/sns/jscode2session' +
    `?appid=${encodeURIComponent(config.wechat.appId)}` +
    `&secret=${encodeURIComponent(config.wechat.appSecret)}` +
    `&js_code=${encodeURIComponent(code)}` +
    '&grant_type=authorization_code'

  const res = await fetch(url)
  if (!res.ok) {
    throw ApiError.badRequest(`微信接口返回 ${res.status}`, 'WX_HTTP_ERROR')
  }
  const data = (await res.json()) as {
    openid?: string
    unionid?: string
    session_key?: string
    errcode?: number
    errmsg?: string
  }
  if (!data.openid) {
    throw ApiError.badRequest(`微信登录失败：${data.errcode ?? ''} ${data.errmsg ?? ''}`.trim(), 'WX_LOGIN_FAILED')
  }
  return { openid: data.openid, unionid: data.unionid, sessionKey: data.session_key }
}
