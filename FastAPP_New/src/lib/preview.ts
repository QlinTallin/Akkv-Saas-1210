/**
 * H5 预览（桌面后台右栏那个手机框）用的"草稿覆盖"。
 *
 * 背景：后台编辑的是草稿，客户看到的仍是已发布内容。预览要显示**草稿的样子**，
 * 否则改完文案看不到效果，等于没有预览。
 *
 * 做法：H5 页面由后台 iframe 打开，地址上带 ?pt=<后台登录 token>。
 *  - 有 pt → 额外请求一次 /api/admin/content/draft，把草稿里的可编辑面覆盖到已发布数据上；
 *  - 没有 pt（正常用户访问）→ 什么都不做，直接返回已发布数据。
 *
 * 只在内存里缓存一次，避免预览里每翻一个页面都打一次接口。
 */
import type { SiteContent, SiteConfig } from '@/shared/types'
import { API_BASE } from '@/api/http'

interface DraftPayload {
  studio?: Partial<SiteContent['studio']>
  settings?: {
    businessHours?: SiteConfig['businessHours']
    payment?: SiteConfig['payment']
    policies?: Record<string, string>
  }
  texts?: Record<string, string>
  packages?: SiteContent['packages']
  partners?: SiteContent['partners']
  notices?: SiteContent['notices']
  comicCons?: SiteContent['comicCons']
}

function previewToken(): string {
  if (typeof window === 'undefined') return ''
  try {
    return new URLSearchParams(window.location.search).get('pt') ?? ''
  } catch {
    return ''
  }
}

let cache: { token: string; payload: DraftPayload | null } | null = null

async function loadDraft(token: string): Promise<DraftPayload | null> {
  if (cache && cache.token === token) return cache.payload
  try {
    const res = await fetch(`${API_BASE}/api/admin/content/draft`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!res.ok) {
      cache = { token, payload: null }
      return null
    }
    const body = (await res.json()) as { data?: { draft?: { payload?: DraftPayload } | null } }
    const payload = body?.data?.draft?.payload ?? null
    cache = { token, payload }
    return payload
  } catch {
    cache = { token, payload: null }
    return null
  }
}

/** 把草稿叠到已发布数据上；没有 pt 或没有草稿时原样返回。 */
export async function withPreviewDraft(site: SiteContent): Promise<SiteContent> {
  const token = previewToken()
  if (!token) return site
  const draft = await loadDraft(token)
  if (!draft) return site

  const cfg: SiteConfig = { ...site.config, ...(draft.settings ?? {}) }
  if (draft.settings?.policies) {
    cfg.policies = { ...(site.config.policies ?? {}), ...draft.settings.policies }
  }

  return {
    ...site,
    studio: { ...site.studio, ...(draft.studio ?? {}) },
    texts: { ...(site.texts ?? {}), ...(draft.texts ?? {}) },
    config: cfg,
    packages: draft.packages ?? site.packages,
    partners: draft.partners ?? site.partners,
    notices: draft.notices ?? site.notices,
    comicCons: draft.comicCons ?? site.comicCons,
  }
}
