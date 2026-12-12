/**
 * H5 预览的"草稿覆盖"——现在完全由服务端完成，前端不再碰后台 JWT。
 *
 * 背景：后台编辑的是草稿，客户看到的仍是已发布内容。预览要显示**草稿的样子**。
 * 演进过程：
 *   老做法：iframe 地址带 ?pt=<后台登录 token>，前端拿这个 30 天有效期的 JWT
 *           去请求 /api/admin/content/draft，再把草稿叠到已发布数据上。
 *           问题：长期令牌进了 URL / 浏览器历史 / 日志，泄露面太大。
 *   现做法：后台先 POST /api/preview/session 换一次性短效码（TTL 5 分钟），
 *           iframe 打开 /api/preview/page?code=...；服务端消费 code 后注入
 *           短效会话码（x-preview-token 头），/api/site 看到这个头就把草稿
 *           合并进响应。URL 里不再出现长期 JWT。
 *
 * 所以这里只是兼容壳：`?pt=` 入口的**前端使用已删除**（不再读 URL 里的 token），
 * 保留函数名是为了不动调用点，业务上它不再需要做任何事。
 *
 * TODO(backend): FastAPP_Server/src/routes/preview.ts 里 /api/preview/page?token=
 * 的兼容分支仍认 JWT，确认没有老客户端后再删。
 */
import type { SiteContent } from '@/shared/types'

/**
 * @deprecated 草稿覆盖已在服务端 /api/site + x-preview-token 完成；
 * 前端不再读取、也不再使用 `?pt=` 里的长期 JWT。
 */
export async function withPreviewDraft(site: SiteContent): Promise<SiteContent> {
  return site
}
