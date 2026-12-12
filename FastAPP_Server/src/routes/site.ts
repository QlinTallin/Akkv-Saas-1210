import { Router } from 'express'
import { z } from 'zod'
import { config } from '../config'
import { optionalAuth } from '../auth'
import { previewPayloadFrom } from '../lib/preview'
import { one, query } from '../db'
import { ApiError, h, ok } from '../http'
import { mapPackage, mapPhoto, type PackageRow, type PhotoRow } from '../lib/mappers'
import { DEFAULT_HOURS, loadBusinessHours } from '../services/schedule'
import { readPolicies } from '../lib/policies'
import { tenantId } from '../lib/tenant'
import { calcAmounts, subtotalOf } from '../lib/money'
import { loadDepositRule } from '../lib/paymentSettings'
import { loadOrderCoupon } from '../lib/couponOrder'

export const siteRouter = Router()

interface KVRow {
  k: string
  v: string
}
interface SettingRow {
  k: string
  v: unknown
}
interface ComicMediaRow {
  id: string
  con_id: string
  url: string
  kind: 'poster' | 'banner'
  sort: number
}

/** settings 里的 JSON 取值，坏数据不能把首页打挂 */
function pick<T>(rows: SettingRow[], key: string, fallback: T): T {
  const row = rows.find((r) => r.k === key)
  if (!row) return fallback
  if (row.v === null || row.v === undefined) return fallback
  if (typeof row.v === 'string') {
    try {
      return JSON.parse(row.v) as T
    } catch {
      return fallback
    }
  }
  return row.v as T
}

/**
 * GET /api/site
 *
 * 一次把首页需要的全部内容取回：
 * 小程序端 2C4G 的后端不需要"细粒度接口"，一次请求比 9 个并发更适合弱网。
 */
siteRouter.get(
  '/',
  h(async (req, res) => {
    const [
      packages,
      photos,
      comicCons,
      equipment,
      partners,
      notices,
      textRows,
      settingRows,
      photographers,
      comicMedia,
    ] = await Promise.all([
        query<PackageRow>('SELECT * FROM packages WHERE active = 1 AND tenant_id = ? ORDER BY sort, id', [tenantId()]),
        query<PhotoRow>('SELECT id, url, title, category, brand_id, featured, hero, ratio FROM photos WHERE tenant_id = ? ORDER BY sort, id',
          [tenantId()]),
        query<{
          id: string
          name: string
          cover_url: string
          start_date: string
          end_date: string
          location: string
          description: string | null
        }>('SELECT id, name, cover_url, start_date, end_date, location, description FROM comic_cons WHERE tenant_id = ? ORDER BY sort, start_date',
          [tenantId()]),
        query<{ id: string; name: string; category: string; brand: string; icon: string | null }>(
          'SELECT id, name, category, brand, icon FROM equipment WHERE tenant_id = ? ORDER BY sort, id',
          [tenantId()],
        ),
        query<{ id: string; name: string; category: string; logo_url: string | null; icon: string | null }>(
          'SELECT id, name, category, logo_url, icon FROM partners WHERE tenant_id = ? ORDER BY sort, id',
          [tenantId()],
        ),
        query<{ id: string; title: string; content: string; published_at: string; pinned: number }>(
          'SELECT id, title, content, published_at, pinned FROM notices WHERE tenant_id = ? ORDER BY pinned DESC, published_at DESC LIMIT 20',
          [tenantId()],
        ),
        query<KVRow>('SELECT k, v FROM texts'),
        query<SettingRow>('SELECT k, v FROM settings'),
        query<{ value: string; label: string; intro: string | null; avatar_url: string | null; active: number }>(
          'SELECT value, label, intro, avatar_url, active FROM photographers WHERE tenant_id = ? ORDER BY sort',
          [tenantId()],
        ),
        // 漫展宣传图（021 迁移）。表不在时这里会 500，属预期：迁移没跑就该暴露出来。
        query<ComicMediaRow>('SELECT id, con_id, url, kind, sort FROM comic_media ORDER BY con_id, sort, id'),
      ])

    const mediaByCon = new Map<string, ComicMediaRow[]>()
    for (const m of comicMedia) {
      const list = mediaByCon.get(m.con_id)
      if (list) list.push(m)
      else mediaByCon.set(m.con_id, [m])
    }

    const texts: Record<string, string> = {}
    for (const t of textRows) texts[t.k] = t.v

    const studioExtra = pick<{ foundedYear?: number; families?: number; rating?: number }>(settingRows, 'studio', {})
    const payment = pick(settingRows, 'payment', { depositRate: 0.3, minDepositCents: 0, onlineEnabled: false })
    // 营业参数取代旧的「三个固定时段模板」：时段现在由商品时长现场推算
    const businessHours = await loadBusinessHours().catch(() => DEFAULT_HOURS)
    const categories = pick<{ value: string; label: string }[]>(settingRows, 'categories', [])
    const policies = pick<Record<string, string>>(settingRows, 'policies', {})

    // 后台「小程序内容 › 预览」走的这条：带预览 cookie 时，用草稿覆盖线上内容。
    // 覆盖不了的字段就保持线上值，宁可预览里少改一处，也不能把首页打挂。
    const draft = await previewPayloadFrom(req)
    if (draft) {
      for (const [k, v] of Object.entries(draft.texts ?? {})) {
        if (typeof v === 'string') texts[k] = v
      }
      for (const key of ['foundedYear', 'families', 'rating'] as const) {
        const v = (draft.studio ?? {})[key]
        if (typeof v === 'number') (studioExtra as Record<string, unknown>)[key] = v
      }
      Object.assign(payment, draft.settings?.payment ?? {})
      Object.assign(policies, draft.settings?.policies ?? {})
      for (const p of draft.packages ?? []) {
        const row = packages.find((r) => r.id === p.id)
        if (!row) continue
        row.name = p.name
        row.description = p.description
        row.price = p.price
        row.price_xiaqi = p.priceXiaqi
        row.duration_min = p.durationMin
        row.buffer_min = p.bufferMin
        row.retouch_count = p.retouchCount
        row.active = p.active
      }
    }

    // 「客户约定」两条规则缺省时补默认值（5 / 7），两端直接读，不用各自兜底。
    // 输出仍是字符串 map，跟 policies 原来的契约一致。
    const policyValues = readPolicies(policies)
    const policiesOut: Record<string, string> = {}
    for (const [k, v] of Object.entries(policyValues)) {
      policiesOut[k] = typeof v === 'string' ? v : String(v)
    }

    ok(res, {
      studio: {
        name: texts['studio.name'] ?? '两小只摄影',
        enName: texts['studio.en_name'] ?? 'Qlin',
        tagline: texts['studio.tagline'] ?? '',
        intro: texts['studio.intro'] ?? '',
        mode: texts['studio.mode'] ?? '',
        phone: texts['studio.phone'] ?? '',
        wechat: texts['studio.wechat'] ?? '',
        ...(texts['studio.email'] ? { email: texts['studio.email'] } : {}),
        foundedYear: studioExtra.foundedYear ?? 2020,
        ...(studioExtra.families !== undefined ? { families: studioExtra.families } : {}),
        ...(studioExtra.rating !== undefined ? { rating: studioExtra.rating } : {}),
      },
      packages: packages.map(mapPackage),
      photos: photos.map((row) => {
        const photo = mapPhoto(row)
        return { ...photo, url: absoluteUrl(photo.url) }
      }),
      comicCons: comicCons.map((c) => ({
        id: c.id,
        name: c.name,
        // coverUrl 保留：老版本小程序只认这个字段
        coverUrl: c.cover_url,
        startDate: c.start_date,
        endDate: c.end_date,
        location: c.location,
        ...(c.description ? { description: c.description } : {}),
        media: (mediaByCon.get(c.id) ?? []).map((m) => ({
          id: m.id,
          url: absoluteUrl(m.url),
          kind: m.kind,
          sort: m.sort,
        })),
      })),
      equipment: equipment.map((e) => ({
        id: e.id,
        name: e.name,
        category: e.category,
        brand: e.brand,
        ...(e.icon ? { icon: e.icon } : {}),
      })),
      partners: partners.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        ...(p.logo_url ? { logoUrl: p.logo_url } : {}),
        ...(p.icon ? { icon: p.icon } : {}),
      })),
      notices: notices.map((n) => ({
        id: n.id,
        title: n.title,
        content: n.content,
        publishedAt: n.published_at,
        ...(n.pinned ? { pinned: true } : {}),
      })),
      texts,
      config: {
        photographers: photographers.map((p) => ({
          value: p.value,
          label: p.label,
          ...(p.avatar_url ? { avatarUrl: p.avatar_url } : {}),
          ...(p.intro ? { intro: p.intro } : {}),
          active: p.active === 1,
        })),
        payment,
        businessHours,
        categories,
        policies: policiesOut,
      },
    })
  }),
)

/**
 * POST /api/site/quote —— 下单前报价（定金 / 尾款 / 优惠）
 *
 * 定金比例的**唯一来源**是 settings.payment（默认 30%，下限 0），
 * 这里和下单走同一个 calcAmounts；小程序端只展示接口返回值，不再本地硬编码比例。
 * GET /api/site 仍然下发 config.payment 供老客户端使用，但不作为计算依据。
 */
const quoteSchema = z.object({
  packageId: z.string().min(1),
  photographer: z.enum(['qinglin', 'xiaqi']).default('qinglin'),
  guestCount: z.number().int().min(1).max(50).default(1),
  couponId: z.string().min(1).optional(),
})

siteRouter.post(
  '/quote',
  optionalAuth,
  h(async (req, res) => {
    const input = quoteSchema.parse(req.body ?? {})
    const pkg = await one<{
      id: string
      price: number
      price_xiaqi: number | null
      per_person: number
      min_guests: number
      service_type: string
    }>(
      'SELECT id, price, price_xiaqi, per_person, min_guests, service_type FROM packages WHERE id = ? AND active = 1 AND tenant_id = ? LIMIT 1',
      [input.packageId, tenantId()],
    )
    if (!pkg) throw ApiError.notFound('套餐不存在或已下架', 'PACKAGE_NOT_FOUND')

    const subtotal = subtotalOf(
      { price: pkg.price, priceXiaqi: pkg.price_xiaqi, perPerson: pkg.per_person === 1 },
      input.photographer,
      input.guestCount,
    )

    let discount = 0
    if (input.couponId) {
      if (!req.user) throw ApiError.unauthorized('使用优惠券请先登录', 'UNAUTHORIZED')
      const checked = await loadOrderCoupon({
        couponId: input.couponId,
        userId: req.user.id,
        subtotal,
        packageServiceType: pkg.service_type,
        packageId: pkg.id,
      })
      discount = checked.discount
    }

    const rule = await loadDepositRule()
    const amounts = calcAmounts(subtotal, discount, rule)
    ok(res, {
      subtotal,
      discount: amounts.discount,
      total: amounts.total,
      deposit: amounts.deposit,
      balance: amounts.balance,
      depositRate: rule.rate,
      minDepositCents: rule.minDepositCents,
    })
  }),
)

/** GET /api/site/health —— 部署自检用：能连库、能读配置 */
siteRouter.get(
  '/health',
  h(async (_req, res) => {
    const row = await one<{ ok: number }>('SELECT 1 AS ok')
    ok(res, { ok: row?.ok === 1, time: new Date().toISOString() })
  }),
)

/**
 * 把相对路径补成绝对地址。
 *
 * 演示图存在服务端 public/demo 下（`/static/demo/p1.jpg`），
 * 前端拿到相对路径拼不出图 —— 但把域名写进数据库又会让换 IP 时全废。
 * 所以只在出口处补全：库里存相对路径，响应里给绝对地址。
 */
function absoluteUrl(url: string | null | undefined): string {
  if (!url) return ''
  if (/^https?:\/\//i.test(url) || url.startsWith('data:')) return url
  return `${config.publicBase.replace(/\/$/, '')}${url.startsWith('/') ? '' : '/'}${url}`
}
