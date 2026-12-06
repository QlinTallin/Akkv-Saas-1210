/**
 * 客户端来源判定（2026-12-06）
 *
 * 背景：用户明确要求「拍摄完成 → 待拷贝」只能由现场拍摄的人在手机端确认 ——
 * 人还在现场，电脑前的人先把单子点成"待拷贝"，之后谁也说不清到底拍完没有。
 * 桌面工作台因此移除了这个动作，后端再补一道来源闸门，防止绕过 UI 直接调接口。
 *
 * 判定依据（按优先级）：
 *   1. 自定义头 `X-Client: merchant-mobile` —— 商家端 `src/api/http.ts` 的 request()
 *      统一带上，最可靠（桌面端 WebView2 不会带这个值）；
 *   2. UA 含 `Android` —— 兼容还没升级的旧安卓包（Capacitor WebView 的 UA 一定带
 *      Android，桌面 Tauri 的 WebView2 一定不带），只作兜底，不作为唯一依据。
 *
 * 后台补录：管理员（role=admin）显式带 `?force=1` / `force=true` 或 body `force:true`
 * 才放行，用于补录历史单。普通摄影师即使带 force 也不放行 —— 补录是管理动作。
 */

/** 商家手机端统一来源头（值小写比较） */
export const MOBILE_CLIENT_HEADER = 'x-client'
export const MOBILE_CLIENT_VALUE = 'merchant-mobile'

/** 403 时返回给客户端的人话提示（安卓端会原样弹出） */
export const MOBILE_ONLY_MESSAGE = '拍摄完成请在手机端确认'

const ANDROID_UA = /\bandroid\b/i

function normalize(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return (value[0] ?? '').trim().toLowerCase()
  return (value ?? '').trim().toLowerCase()
}

export interface ClientSource {
  xClient?: string | string[] | undefined
  userAgent?: string | string[] | undefined
}

/** 请求是否来自商家手机端（自定义头优先，旧安卓包 UA 兜底） */
export function isMobileMerchant(source: ClientSource): boolean {
  if (normalize(source.xClient) === MOBILE_CLIENT_VALUE) return true
  return ANDROID_UA.test(normalize(source.userAgent))
}

/** 管理员显式补录：force 只认 true / '1' / 'true'，且角色必须是 admin */
export function isAdminForce(role: string | undefined, force: unknown): boolean {
  if (role !== 'admin') return false
  if (force === true) return true
  if (typeof force === 'string') {
    const v = force.trim().toLowerCase()
    return v === '1' || v === 'true'
  }
  return false
}
