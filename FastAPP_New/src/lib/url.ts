import { API_BASE } from '@/api/http'
import { resolveAbsoluteUrl } from './absolute-url'

/**
 * 后端返回的图片/下载地址 → 小程序能加载的完整地址。
 *
 * 后端（FastAPP_Server）本地存储返回的 url 形如
 *   http://192.168.100.249:3000/uploads/orders/xxx.jpg
 * 但历史上也出现过「相对路径 /uploads/x.jpg」「协议相对 //host/x.jpg」两种情况。
 * 这里统一收口，页面里不要再自己拼字符串。
 *
 * 关键约定：**已经是 http(s) 绝对地址的一律原样返回**，不做任何 host/路径重写，
 * 避免把深路径拼坏（真机事故：`/uploads/t-default/delivery/2026/12/x.jpg` 被拼成
 * `/uploads/t-default.x.jpg`）。具体规则与单测见 `lib/absolute-url.ts`。
 *
 * 不做网络请求、不依赖 URL 构造函数（部分小程序基础库没有全局 URL）。
 */
export function absoluteUrl(url?: string | null): string {
  return resolveAbsoluteUrl(url, API_BASE)
}
