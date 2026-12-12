import { Router } from 'express'
import { z } from 'zod'
import { requireAdmin, requireAuth, requireMerchant } from '../auth'
import { exec, one, query } from '../db'
import { ApiError, h, ok } from '../http'
import { tenantId } from '../lib/tenant'
import { newId } from '../lib/id'
import { isDate, todayStr } from '../lib/time'
import {
  clearDraft,
  draftDeleteItem,
  draftInsertItem,
  draftPatchItem,
  draftSetRules,
  draftSetStudio,
  draftSetText,
  snapshotCurrent,
  listVersions,
  loadDraft,
  publishDraft,
  restoreToDraft,
  saveDraft,
  type ContentPayload,
} from '../services/content'

export const adminContentRouter = Router()

adminContentRouter.use(requireAuth, requireMerchant)

/** 漫展宣传图：一展多图，存在 comic_media（021 迁移）。 */
interface ComicMediaRow {
  id: string
  con_id: string
  url: string
  kind: 'poster' | 'banner'
  sort: number
  created_at: string
}

async function loadComicMedia(conId: string): Promise<ComicMediaRow[]> {
  return query<ComicMediaRow>(
    'SELECT id, con_id, url, kind, sort, created_at FROM comic_media WHERE con_id = ? ORDER BY sort, id',
    [conId],
  )
}

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

/**
 * GET /api/admin/content
 *
 * 一次取回"小程序上会显示的全部内容"，包括已下架的商品 ——
 * 后台要能看到下架项并重新上架，所以这里不能用 /api/site 的过滤版本。
 */
adminContentRouter.get(
  '/',
  h(async (_req, res) => {
    const [
      packages,
      comicCons,
      notices,
      equipment,
      partners,
      photos,
      texts,
      settings,
      comicMedia,
    ] = await Promise.all([
      query('SELECT * FROM packages WHERE tenant_id = ? ORDER BY sort, id', [tenantId()]),
      query('SELECT * FROM comic_cons WHERE tenant_id = ? ORDER BY start_date DESC, sort', [tenantId()]),
      query('SELECT * FROM notices WHERE tenant_id = ? ORDER BY pinned DESC, published_at DESC', [tenantId()]),
      query('SELECT * FROM equipment WHERE tenant_id = ? ORDER BY category, sort, id', [tenantId()]),
      query('SELECT * FROM partners WHERE tenant_id = ? ORDER BY sort, id', [tenantId()]),
      query('SELECT * FROM photos WHERE tenant_id = ? ORDER BY sort, id', [tenantId()]),
      query<{ k: string; v: string }>('SELECT k, v FROM texts ORDER BY k'),
      query<{ k: string; v: unknown }>('SELECT k, v FROM settings ORDER BY k'),
      query<ComicMediaRow>('SELECT id, con_id, url, kind, sort, created_at FROM comic_media ORDER BY con_id, sort, id'),
    ])
    // 一展多图：按 con_id 分组后挂到每条漫展上，后台卡片直接渲染缩略图
    const mediaByCon = new Map<string, ComicMediaRow[]>()
    for (const m of comicMedia) {
      const list = mediaByCon.get(m.con_id)
      if (list) list.push(m)
      else mediaByCon.set(m.con_id, [m])
    }
    const textMap: Record<string, string> = {}
    for (const t of texts) textMap[t.k] = t.v
    const studioRow = settings.find((r) => r.k === 'studio')
    const studioExtra = (typeof studioRow?.v === 'string' ? JSON.parse(studioRow.v) : studioRow?.v) ?? {}
    ok(res, {
      packages,
      comicCons: comicCons.map((c) => ({
        ...c,
        media: mediaByCon.get(String(c.id)) ?? [],
      })),
      notices,
      equipment,
      partners,
      photos,
      texts: textMap,
      studio: {
        name: textMap['studio.name'] ?? '',
        enName: textMap['studio.en_name'] ?? '',
        tagline: textMap['studio.tagline'] ?? '',
        intro: textMap['studio.intro'] ?? '',
        mode: textMap['studio.mode'] ?? '',
        phone: textMap['studio.phone'] ?? '',
        wechat: textMap['studio.wechat'] ?? '',
        email: textMap['studio.email'] ?? '',
        foundedYear: studioExtra.foundedYear ?? 2020,
        families: studioExtra.families ?? 0,
        rating: studioExtra.rating ?? 0,
      },
    })
  }),
)

/* ---------------------------------------------------------------------------
 * 拍摄套餐：价格、时长、精修张数是最常改的三样
 * ------------------------------------------------------------------------- */

const PACKAGE_PATCH = z.object({
  name: z.string().min(1).max(64).optional(),
  description: z.string().max(255).optional(),
  price: z.number().int().min(0).max(10_000_000).optional(),
  priceXiaqi: z.number().int().min(0).max(10_000_000).nullable().optional(),
  duration: z.string().max(32).optional(),
  durationMin: z.number().int().min(10).max(600).optional(),
  bufferMin: z.number().int().min(0).max(240).optional(),
  retouchCount: z.number().int().min(0).max(999).nullable().optional(),
  // 交期承诺：套系可单独覆盖工作室默认；传 null = 恢复跟随默认
  slaSelectDays: z.number().int().min(1).max(90).nullable().optional(),
  slaDeliverDays: z.number().int().min(1).max(180).nullable().optional(),
  perPerson: z.boolean().optional(),
  minGuests: z.number().int().min(1).max(50).optional(),
  active: z.boolean().optional(),
  sort: z.number().int().min(0).max(999).optional(),
})

adminContentRouter.patch(
  '/packages/:id',
  // 店长可改全部；摄影师只能改「自己那档」的价格（青麟改 price、夏七改 price_xiaqi），
  // 其余字段（名称/时长/缓冲/精修）仍属店长职责，避免误改影响排期切分。
  requireMerchant,
  h(async (req, res) => {
    const id = req.params.id as string
    const body = PACKAGE_PATCH.parse(req.body)
    if (req.user!.role !== 'admin') {
      const me = req.user!.photographer
      const allowed = me === 'xiaqi' ? ['priceXiaqi'] : me === 'qinglin' ? ['price'] : []
      const touched = Object.keys(body).filter((k) => (body as Record<string, unknown>)[k] !== undefined)
      const illegal = touched.filter((k) => !allowed.includes(k))
      if (!me) throw ApiError.forbidden('这个账号还没绑定摄影师，改不了价格', 'NO_PHOTOGRAPHER')
      if (illegal.length) {
        throw ApiError.forbidden(
          `摄影师只能改自己的报价（你只能改 ${allowed.join('/')}），其余字段找店长`,
          'PRICE_SCOPE',
        )
      }
    }
    const exists = await one<{ id: string }>('SELECT id FROM packages WHERE id = ? LIMIT 1', [id])
    if (!exists) throw ApiError.notFound('套餐不存在', 'PACKAGE_NOT_FOUND')

    const map: Record<string, string> = {
      name: 'name',
      description: 'description',
      price: 'price',
      priceXiaqi: 'price_xiaqi',
      duration: 'duration',
      durationMin: 'duration_min',
      bufferMin: 'buffer_min',
      retouchCount: 'retouch_count',
      slaSelectDays: 'sla_select_days',
      slaDeliverDays: 'sla_deliver_days',
      perPerson: 'per_person',
      minGuests: 'min_guests',
      active: 'active',
      sort: 'sort',
    }
    const sets: string[] = []
    const params: unknown[] = []
    for (const [key, col] of Object.entries(map)) {
      const value = (body as Record<string, unknown>)[key]
      if (value === undefined) continue
      sets.push(`${col} = ?`)
      params.push(typeof value === 'boolean' ? (value ? 1 : 0) : value)
    }
    if (sets.length === 0) throw ApiError.badRequest('没有要改的字段', 'EMPTY_PATCH')
    params.push(id)
    await exec(`UPDATE packages SET ${sets.join(', ')} WHERE id = ?`, params)
    ok(res, { ok: true })
  }),
)

/* ---------------------------------------------------------------------------
 * 漫展计划：首页横滑卡片的数据源
 * ------------------------------------------------------------------------- */

const COMIC_BODY = z.object({
  name: z.string().min(1).max(64),
  coverUrl: z.string().max(512).default(''),
  startDate: DATE,
  endDate: DATE,
  location: z.string().max(128).default(''),
  description: z.string().max(512).nullable().optional(),
  sort: z.number().int().min(0).max(999).default(0),
})

adminContentRouter.post(
  '/comic-cons',
  requireMerchant,
  h(async (req, res) => {
    const b = COMIC_BODY.parse(req.body)
    if (b.endDate < b.startDate) throw ApiError.badRequest('结束日不能早于开始日', 'BAD_RANGE')
    const id = `cc-${Date.now().toString(36)}`
    await exec(
      `INSERT INTO comic_cons (id, name, cover_url, start_date, end_date, location, description, sort)
       VALUES (?,?,?,?,?,?,?,?)`,
      [id, b.name, b.coverUrl, b.startDate, b.endDate, b.location, b.description ?? null, b.sort],
    )
    ok(res, { id })
  }),
)

adminContentRouter.patch(
  '/comic-cons/:id',
  requireMerchant,
  h(async (req, res) => {
    const id = req.params.id as string
    const b = COMIC_BODY.partial().parse(req.body)
    const map: Record<string, string> = {
      name: 'name',
      coverUrl: 'cover_url',
      startDate: 'start_date',
      endDate: 'end_date',
      location: 'location',
      description: 'description',
      sort: 'sort',
    }
    const sets: string[] = []
    const params: unknown[] = []
    for (const [key, col] of Object.entries(map)) {
      const value = (b as Record<string, unknown>)[key]
      if (value === undefined) continue
      sets.push(`${col} = ?`)
      params.push(value)
    }
    if (sets.length === 0) throw ApiError.badRequest('没有要改的字段', 'EMPTY_PATCH')
    params.push(id)
    const r = await exec(`UPDATE comic_cons SET ${sets.join(', ')} WHERE id = ?`, params)
    if (r.affectedRows === 0) throw ApiError.notFound('漫展不存在', 'COMIC_NOT_FOUND')
    ok(res, { ok: true })
  }),
)

adminContentRouter.delete(
  '/comic-cons/:id',
  requireMerchant,
  h(async (req, res) => {
    const r = await exec('DELETE FROM comic_cons WHERE id = ?', [req.params.id as string])
    if (r.affectedRows === 0) throw ApiError.notFound('漫展不存在', 'COMIC_NOT_FOUND')
    ok(res, { ok: true })
  }),
)

/* ---------------------------------------------------------------------------
 * 漫展宣传图（comic_media）
 *
 * 独立挂在 /api/admin/comic-cons 下，不走草稿：图片是上传后立刻可预览的素材，
 * 每条记录直接在线上表里增删；cover_url 继续作为老版本小程序/老数据的兼容封面，
 * 一条漫展还没有封面时，第一张宣传图会自动回填它。
 * ------------------------------------------------------------------------- */

export const comicMediaRouter = Router()

comicMediaRouter.use(requireAuth, requireMerchant)

const COMIC_MEDIA_BODY = z.object({
  url: z.string().min(1).max(1024),
  kind: z.enum(['poster', 'banner']).default('poster'),
})

comicMediaRouter.post(
  '/:id/media',
  requireAdmin,
  h(async (req, res) => {
    const conId = req.params.id as string
    const b = COMIC_MEDIA_BODY.parse(req.body)
    const con = await one<{ id: string; cover_url: string }>(
      'SELECT id, cover_url FROM comic_cons WHERE id = ? LIMIT 1',
      [conId],
    )
    if (!con) throw ApiError.notFound('漫展不存在', 'COMIC_NOT_FOUND')

    const last = await one<{ maxSort: number | null }>(
      'SELECT MAX(sort) AS maxSort FROM comic_media WHERE con_id = ?',
      [conId],
    )
    const id = newId('cm')
    await exec('INSERT INTO comic_media (id, con_id, url, kind, sort) VALUES (?,?,?,?,?)', [
      id,
      conId,
      b.url,
      b.kind,
      Number(last?.maxSort ?? -1) + 1,
    ])
    // 兼容：还没有封面时，第一张图回填 cover_url（cover_url 是 VARCHAR(512)，超长就跳过）
    if (!con.cover_url && b.url.length <= 512) {
      await exec('UPDATE comic_cons SET cover_url = ? WHERE id = ?', [b.url, conId])
    }
    ok(res, { id, media: await loadComicMedia(conId) })
  }),
)

comicMediaRouter.delete(
  '/:id/media/:mediaId',
  requireAdmin,
  h(async (req, res) => {
    const conId = req.params.id as string
    const mediaId = req.params.mediaId as string
    const row = await one<{ url: string }>('SELECT url FROM comic_media WHERE id = ? AND con_id = ? LIMIT 1', [
      mediaId,
      conId,
    ])
    if (!row) throw ApiError.notFound('宣传图不存在', 'COMIC_MEDIA_NOT_FOUND')
    await exec('DELETE FROM comic_media WHERE id = ? AND con_id = ?', [mediaId, conId])

    // 删掉的正好是兼容封面时，换下一张，别让老版本小程序显示裂图
    const cover = await one<{ cover_url: string }>('SELECT cover_url FROM comic_cons WHERE id = ? LIMIT 1', [conId])
    if (cover && cover.cover_url === row.url) {
      const next = await one<{ url: string }>(
        'SELECT url FROM comic_media WHERE con_id = ? ORDER BY sort, id LIMIT 1',
        [conId],
      )
      await exec('UPDATE comic_cons SET cover_url = ? WHERE id = ?', [next?.url ?? '', conId])
    }
    ok(res, { ok: true, media: await loadComicMedia(conId) })
  }),
)

/* ---------------------------------------------------------------------------
 * 公告
 * ------------------------------------------------------------------------- */

const NOTICE_BODY = z.object({
  title: z.string().min(1).max(128),
  content: z.string().min(1).max(5000),
  publishedAt: DATE.optional(),
  pinned: z.boolean().default(false),
})

adminContentRouter.post(
  '/notices',
  requireAdmin,
  h(async (req, res) => {
    const b = NOTICE_BODY.parse(req.body)
    const id = `nt-${Date.now().toString(36)}`
    await exec('INSERT INTO notices (id, title, content, published_at, pinned) VALUES (?,?,?,?,?)', [
      id,
      b.title,
      b.content,
      b.publishedAt ?? todayStr(),
      b.pinned ? 1 : 0,
    ])
    ok(res, { id })
  }),
)

adminContentRouter.patch(
  '/notices/:id',
  requireAdmin,
  h(async (req, res) => {
    const id = req.params.id as string
    const b = NOTICE_BODY.partial().parse(req.body)
    const map: Record<string, string> = {
      title: 'title',
      content: 'content',
      publishedAt: 'published_at',
      pinned: 'pinned',
    }
    const sets: string[] = []
    const params: unknown[] = []
    for (const [key, col] of Object.entries(map)) {
      const value = (b as Record<string, unknown>)[key]
      if (value === undefined) continue
      sets.push(`${col} = ?`)
      params.push(typeof value === 'boolean' ? (value ? 1 : 0) : value)
    }
    if (sets.length === 0) throw ApiError.badRequest('没有要改的字段', 'EMPTY_PATCH')
    params.push(id)
    const r = await exec(`UPDATE notices SET ${sets.join(', ')} WHERE id = ?`, params)
    if (r.affectedRows === 0) throw ApiError.notFound('公告不存在', 'NOTICE_NOT_FOUND')
    ok(res, { ok: true })
  }),
)

adminContentRouter.delete(
  '/notices/:id',
  requireAdmin,
  h(async (req, res) => {
    const r = await exec('DELETE FROM notices WHERE id = ?', [req.params.id as string])
    if (r.affectedRows === 0) throw ApiError.notFound('公告不存在', 'NOTICE_NOT_FOUND')
    ok(res, { ok: true })
  }),
)

/* ---------------------------------------------------------------------------
 * 设备台账
 *
 * 现在只记"有什么"，够首页四宫格和小程序设备页用；
 * SOP 04 §7.1 要求的那套资产字段（序列号/保修/保管人/替代设备）留到资产模块。
 * ------------------------------------------------------------------------- */

const EQUIPMENT_BODY = z.object({
  name: z.string().min(1).max(64),
  category: z.enum(['body', 'lens', 'light', 'gear']),
  status: z.enum(['in_use', 'repairing', 'sold']).default('in_use'),
  statusNote: z.string().max(64).nullable().optional(),
  brand: z.string().max(32).default(''),
  icon: z.string().max(64).nullable().optional(),
  sort: z.number().int().min(0).max(999).default(0),
  // 设备价值相关：全部可空，没登记的就不参与核算（不逼着人填）
  purchasePrice: z.number().int().min(0).max(100_000_00).nullable().optional(),
  purchasedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  expectMonths: z.number().int().min(1).max(240).nullable().optional(),
  maintenanceCost: z.number().int().min(0).max(100_000_00).optional(),
  retiredAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
})

adminContentRouter.post(
  '/equipment',
  requireAdmin,
  h(async (req, res) => {
    const b = EQUIPMENT_BODY.parse(req.body)
    const id = `eq-${Date.now().toString(36)}`
    await exec(
      'INSERT INTO equipment (id, name, category, brand, icon, sort, purchase_price, purchased_at, expect_months, maintenance_cost, retired_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [
        id,
        b.name,
        b.category,
        b.brand,
        b.icon ?? null,
        b.sort,
        b.purchasePrice ?? null,
        b.purchasedAt ?? null,
        b.expectMonths ?? 48,
        b.maintenanceCost ?? 0,
        b.retiredAt ?? null,
      ],
    )
    ok(res, { id })
  }),
)

adminContentRouter.patch(
  '/equipment/:id',
  requireAdmin,
  h(async (req, res) => {
    const id = req.params.id as string
    const b = EQUIPMENT_BODY.partial().parse(req.body)
    const map: Record<string, string> = {
      name: 'name',
      category: 'category',
      status: 'status',
      statusNote: 'status_note',
      brand: 'brand',
      icon: 'icon',
      sort: 'sort',
      purchasePrice: 'purchase_price',
      purchasedAt: 'purchased_at',
      expectMonths: 'expect_months',
      maintenanceCost: 'maintenance_cost',
      retiredAt: 'retired_at',
    }
    const sets: string[] = []
    const params: unknown[] = []
    for (const [key, col] of Object.entries(map)) {
      const value = (b as Record<string, unknown>)[key]
      if (value === undefined) continue
      sets.push(`${col} = ?`)
      params.push(value)
    }
    if (sets.length === 0) throw ApiError.badRequest('没有要改的字段', 'EMPTY_PATCH')
    params.push(id)
    const r = await exec(`UPDATE equipment SET ${sets.join(', ')} WHERE id = ?`, params)
    if (r.affectedRows === 0) throw ApiError.notFound('设备不存在', 'EQUIPMENT_NOT_FOUND')
    ok(res, { ok: true })
  }),
)

adminContentRouter.delete(
  '/equipment/:id',
  requireAdmin,
  h(async (req, res) => {
    const r = await exec('DELETE FROM equipment WHERE id = ?', [req.params.id as string])
    if (r.affectedRows === 0) throw ApiError.notFound('设备不存在', 'EQUIPMENT_NOT_FOUND')
    ok(res, { ok: true })
  }),
)

/* ---------------------------------------------------------------------------
 * 合作品牌（= 客片的分类）
 * ------------------------------------------------------------------------- */

const PARTNER_BODY = z.object({
  name: z.string().min(1).max(64),
  category: z.string().max(32).default(''),
  logoUrl: z.string().max(512).nullable().optional(),
  icon: z.string().max(64).nullable().optional(),
  sort: z.number().int().min(0).max(999).default(0),
})

adminContentRouter.post(
  '/partners',
  requireAdmin,
  h(async (req, res) => {
    const b = PARTNER_BODY.parse(req.body)
    const id = `pt-${Date.now().toString(36)}`
    await exec('INSERT INTO partners (id, name, category, logo_url, icon, sort) VALUES (?,?,?,?,?,?)', [
      id,
      b.name,
      b.category,
      b.logoUrl ?? null,
      b.icon ?? null,
      b.sort,
    ])
    ok(res, { id })
  }),
)

/** 改品牌：名字/分类/图标/排序 —— 首页那三个格子和客片页的筛选都读这里 */
adminContentRouter.patch(
  '/partners/:id',
  requireAdmin,
  h(async (req, res) => {
    const id = req.params.id as string
    const b = PARTNER_BODY.partial().parse(req.body)
    const sets: string[] = []
    const params: unknown[] = []
    const push = (col: string, v: unknown) => {
      sets.push(`${col} = ?`)
      params.push(v)
    }
    if (b.name !== undefined) push('name', b.name)
    if (b.category !== undefined) push('category', b.category)
    if (b.logoUrl !== undefined) push('logo_url', b.logoUrl)
    if (b.icon !== undefined) push('icon', b.icon)
    if (b.sort !== undefined) push('sort', b.sort)
    if (sets.length === 0) throw ApiError.badRequest('没有要改的字段', 'NOTHING_TO_UPDATE')
    params.push(id)
    await exec(`UPDATE partners SET ${sets.join(', ')} WHERE id = ?`, params)
    ok(res, await one('SELECT * FROM partners WHERE id = ?', [id]))
  }),
)

adminContentRouter.delete(
  '/partners/:id',
  requireAdmin,
  h(async (req, res) => {
    const id = req.params.id as string
    // 品牌被客片引用时不能直接删：删了客片会变成"无品牌"，首页三个格子就少一个
    const used = await one<{ n: number }>('SELECT COUNT(*) AS n FROM photos WHERE brand_id = ?', [id])
    if (Number(used?.n ?? 0) > 0) {
      throw ApiError.conflict('这个品牌下面还有客片，先把客片挪走或删掉', 'PARTNER_IN_USE')
    }
    const r = await exec('DELETE FROM partners WHERE id = ?', [id])
    if (r.affectedRows === 0) throw ApiError.notFound('品牌不存在', 'PARTNER_NOT_FOUND')
    ok(res, { ok: true })
  }),
)

/** 让 uploads 里的图能被内容模块直接引用（返回可用 URL 列表，按时间倒序） */
adminContentRouter.get(
  '/uploads',
  h(async (_req, res) => {
    const rows = await query<{ url: string; kind: string; created_at: string }>(
      'SELECT url, kind, created_at FROM uploads ORDER BY created_at DESC LIMIT 100',
    )
    ok(res, rows)
  }),
)

/** 一次性把整段文本写完的入口（预约须知这类长文本用） */
adminContentRouter.put(
  '/text/:key',
  requireAdmin,
  h(async (req, res) => {
    const key = req.params.key as string
    if (!/^[a-z0-9._-]{1,40}$/.test(key)) throw ApiError.badRequest('key 不合法', 'BAD_KEY')
    const body = z.object({ value: z.string().max(20000) }).parse(req.body)
    await exec('INSERT INTO texts (k, v) VALUES (?,?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [key, body.value])
    ok(res, { ok: true })
  }),
)

/* ---------------------------------------------------------------------------
 * 工作室信息（首页头图那块文字 + 底部的年份/家庭数/评分）
 *
 * 这些字段分散在两张表：文字在 texts（studio.xxx），数字在 settings（studio JSON）。
 * 后台不该让运营知道这件事，所以合成一个 PUT，一次写完。
 * ------------------------------------------------------------------------- */

const STUDIO_TEXT_KEYS = {
  name: 'studio.name',
  enName: 'studio.en_name',
  tagline: 'studio.tagline',
  intro: 'studio.intro',
  mode: 'studio.mode',
  phone: 'studio.phone',
  wechat: 'studio.wechat',
  email: 'studio.email',
} as const

const STUDIO_PUT = z.object({
  name: z.string().min(1).max(64),
  enName: z.string().max(32).optional(),
  tagline: z.string().max(120).optional(),
  intro: z.string().max(2000).optional(),
  mode: z.string().max(64).optional(),
  phone: z.string().max(32).optional(),
  wechat: z.string().max(64).optional(),
  email: z.string().max(120).optional(),
  foundedYear: z.number().int().min(1900).max(2100).optional(),
  families: z.number().int().min(0).max(10_000_000).optional(),
  rating: z.number().int().min(0).max(100).optional(),
})

adminContentRouter.put(
  '/studio',
  requireAdmin,
  h(async (req, res) => {
    const b = STUDIO_PUT.parse(req.body)
    for (const [field, key] of Object.entries(STUDIO_TEXT_KEYS)) {
      const value = (b as Record<string, unknown>)[field]
      if (value === undefined) continue
      await exec('INSERT INTO texts (k, v) VALUES (?,?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [key, String(value)])
    }
    const extra: Record<string, number> = {}
    if (b.foundedYear !== undefined) extra.foundedYear = b.foundedYear
    if (b.families !== undefined) extra.families = b.families
    if (b.rating !== undefined) extra.rating = b.rating
    if (Object.keys(extra).length > 0) {
      const row = await one<{ v: unknown }>('SELECT v FROM settings WHERE k = ? LIMIT 1', ['studio'])
      const cur = (typeof row?.v === 'string' ? JSON.parse(row.v) : row?.v) ?? {}
      const merged = { ...(cur as Record<string, unknown>), ...extra }
      await exec('INSERT INTO settings (k, v) VALUES (?,?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [
        'studio',
        JSON.stringify(merged),
      ])
    }
    ok(res, { ok: true })
  }),
)

/* ---------------------------------------------------------------------------
 * 文案：每条 key 都能改（预约须知这类长文本也在这里）
 * ------------------------------------------------------------------------- */

adminContentRouter.put(
  '/texts',
  requireAdmin,
  h(async (req, res) => {
    const b = z.object({ value: z.string().max(20000) }).parse(req.body)
    const key = String(req.query.key ?? '').trim()
    if (!/^[a-z0-9._-]{1,40}$/.test(key)) throw ApiError.badRequest('key 不合法', 'BAD_KEY')
    await exec('INSERT INTO texts (k, v) VALUES (?,?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [key, b.value])
    ok(res, { ok: true })
  }),
)

/* ---------------------------------------------------------------------------
 * 客片：标题、归属品牌、分类、排序、是否上首页精选
 * ------------------------------------------------------------------------- */

adminContentRouter.patch(
  '/photos/:id',
  // 摄影师可改自己的客片：名称、精选、首页大图、排序、画幅；「分类」只有店长能定。
  requireMerchant,
  h(async (req, res) => {
    const b = z
      .object({
        title: z.string().max(64).optional(),
        url: z.string().max(500).optional(),
        category: z.string().max(32).optional(),
        brandId: z.string().max(64).nullable().optional(),
        featured: z.boolean().optional(),
        hero: z.boolean().optional(),
        ratio: z.number().min(0.2).max(5).optional(),
        sort: z.number().int().min(0).max(999).optional(),
      })
      .parse(req.body)
    if (b.category !== undefined && req.user!.role !== 'admin') {
      throw ApiError.forbidden('分类由店长设置，摄影师不能改', 'CATEGORY_ADMIN_ONLY')
    }
    const sets: string[] = []
    const params: unknown[] = []
    const push = (col: string, value: unknown) => {
      sets.push(`${col} = ?`)
      params.push(value)
    }
    if (b.title !== undefined) push('title', b.title)
    if (b.url !== undefined) push('url', b.url)
    if (b.category !== undefined) push('category', b.category)
    if (b.brandId !== undefined) push('brand_id', b.brandId)
    if (b.featured !== undefined) push('featured', b.featured ? 1 : 0)
    if (b.hero !== undefined) push('hero', b.hero ? 1 : 0)
    if (b.ratio !== undefined) push('ratio', b.ratio)
    if (b.sort !== undefined) push('sort', b.sort)
    if (sets.length === 0) throw ApiError.badRequest('没有要改的字段', 'NOTHING_TO_UPDATE')
    params.push(req.params.id)
    await exec(`UPDATE photos SET ${sets.join(', ')} WHERE id = ?`, params)
    ok(res, { ok: true })
  }),
)

/* ------------------------------------------------------------ 草稿与发布 */

/**
 * 草稿/发布的思路
 *
 * 编辑时只写 content_drafts（客户看不到），点「发布」才在一个事务里写进业务表
 * 并存一版快照。这样一次改十个字段要么全生效、要么全不生效，改错了也能回滚。
 */

function assertPayload(body: unknown): ContentPayload {
  if (!body || typeof body !== 'object') throw ApiError.badRequest('请求体必须是对象', 'BAD_PAYLOAD')
  const p = body as Partial<ContentPayload>
  const isObj = (v: unknown) => v !== null && typeof v === 'object' && !Array.isArray(v)
  if (!isObj(p.studio)) throw ApiError.badRequest('缺少 studio', 'BAD_PAYLOAD')
  if (!isObj(p.texts)) throw ApiError.badRequest('缺少 texts', 'BAD_PAYLOAD')
  for (const key of ['packages', 'partners', 'notices', 'comicCons'] as const) {
    if (!Array.isArray(p[key])) throw ApiError.badRequest(`缺少 ${key}`, 'BAD_PAYLOAD')
  }
  for (const pkg of p.packages!) {
    if (!pkg.id) throw ApiError.badRequest('套餐缺少 id', 'BAD_PAYLOAD')
    if (!Number.isInteger(pkg.price) || pkg.price < 0) {
      throw ApiError.badRequest(`套餐 ${pkg.name ?? pkg.id} 的价格必须是非负整数（单位：分）`, 'BAD_PRICE')
    }
    if (!Number.isInteger(pkg.durationMin) || pkg.durationMin < 5) {
      throw ApiError.badRequest(`套餐 ${pkg.name ?? pkg.id} 的时长至少 5 分钟`, 'BAD_DURATION')
    }
  }
  return p as ContentPayload
}

adminContentRouter.get(
  '/draft',
  h(async (_req, res) => {
    const draft = await loadDraft()
    const versions = await listVersions(1)
    ok(res, {
      draft: draft ? draft.payload : null,
      draftUpdatedAt: draft ? draft.updatedAt : null,
      lastVersion: versions.length ? versions[0].version : 0,
    })
  }),
)

adminContentRouter.put(
  '/draft',
  requireAdmin,
  h(async (req, res) => {
    const payload = assertPayload(req.body)
    await saveDraft(payload, req.user?.id)
    ok(res, { saved: true, updatedAt: new Date().toISOString() })
  }),
)

adminContentRouter.delete(
  '/draft',
  requireAdmin,
  h(async (_req, res) => {
    await clearDraft()
    ok(res, { cleared: true })
  }),
)

adminContentRouter.post(
  '/publish',
  requireAdmin,
  h(async (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 200) : undefined
    const result = await publishDraft(note, req.user?.id)
    ok(res, result)
  }),
)

adminContentRouter.get(
  '/versions',
  h(async (_req, res) => {
    ok(res, await listVersions(30))
  }),
)

/** 回滚不是"直接生效"：把旧版本灌回草稿，先预览再决定发布 */
adminContentRouter.post(
  '/versions/:version/restore',
  requireAdmin,
  h(async (req, res) => {
    const version = Number(req.params.version)
    if (!Number.isInteger(version) || version < 1) throw ApiError.badRequest('版本号不合法', 'BAD_VERSION')
    const payload = await restoreToDraft(version)
    ok(res, { restored: version, draft: payload })
  }),
)

/** 给当前线上内容拍一版快照（发版前的还原点） */
adminContentRouter.post(
  '/versions',
  requireAdmin,
  h(async (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 200) : '手动存档'
    ok(res, await snapshotCurrent(note, req.user?.id))
  }),
)

/* ------------------------------------------------- 草稿态：同样的路径，写草稿 */

/**
 * 草稿路由
 *
 * 路径和上面那套一模一样，只是挂在 /draft 下面：
 *   PATCH /api/admin/content/draft/packages/:id
 * 请求体也沿用同一套字段名（snake_case），在这里统一转成 payload 的 camelCase。
 *
 * 这样前端只需要在"草稿模式"下把请求路径插一层 /draft，其余代码一行不用改 ——
 * 否则四个 tab、十来个调用点都要为草稿再写一份。
 */
export const contentDraftRouter = Router()

contentDraftRouter.use(requireAuth, requireMerchant)

const SNAKE_TO_CAMEL: Record<string, string> = {
  price_xiaqi: 'priceXiaqi',
  duration_min: 'durationMin',
  buffer_min: 'bufferMin',
  retouch_count: 'retouchCount',
  logo_url: 'logoUrl',
  cover_url: 'coverUrl',
  start_date: 'startDate',
  end_date: 'endDate',
  service_type: 'serviceType',
  per_person: 'perPerson',
  min_guests: 'minGuests',
  headcount_band: 'headcountBand',
  target_type: 'targetType',
  code_only: 'codeOnly',
}

function toCamel(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(body)) out[SNAKE_TO_CAMEL[k] ?? k] = v
  return out
}

function pick(body: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const camel = toCamel(body)
  const out: Record<string, unknown> = {}
  for (const k of keys) if (camel[k] !== undefined) out[k] = camel[k]
  return out
}

const PKG_KEYS = ['name', 'description', 'price', 'priceXiaqi', 'durationMin', 'bufferMin', 'retouchCount', 'active', 'sort']
const PARTNER_KEYS = ['name', 'category', 'icon', 'logoUrl', 'sort']
const NOTICE_KEYS = ['title', 'content', 'pinned']
const COMIC_KEYS = ['name', 'startDate', 'endDate', 'location', 'coverUrl']

contentDraftRouter.patch(
  '/packages/:id',
  requireAdmin,
  h(async (req, res) => {
    await draftPatchItem('packages', String(req.params.id), pick(req.body ?? {}, PKG_KEYS))
    ok(res, { ok: true, draft: true })
  }),
)

contentDraftRouter.patch(
  '/partners/:id',
  requireAdmin,
  h(async (req, res) => {
    await draftPatchItem('partners', String(req.params.id), pick(req.body ?? {}, PARTNER_KEYS))
    ok(res, { ok: true, draft: true })
  }),
)

contentDraftRouter.post(
  '/partners',
  requireAdmin,
  h(async (req, res) => {
    const body = req.body ?? {}
    const id = newId()
    await draftInsertItem('partners', { id, ...pick(body, PARTNER_KEYS), sort: Number(body.sort ?? 0) })
    ok(res, { id, draft: true })
  }),
)

contentDraftRouter.delete(
  '/partners/:id',
  requireAdmin,
  h(async (req, res) => {
    await draftDeleteItem('partners', String(req.params.id))
    ok(res, { ok: true, draft: true })
  }),
)

contentDraftRouter.patch(
  '/notices/:id',
  requireAdmin,
  h(async (req, res) => {
    await draftPatchItem('notices', String(req.params.id), pick(req.body ?? {}, NOTICE_KEYS))
    ok(res, { ok: true, draft: true })
  }),
)

contentDraftRouter.post(
  '/notices',
  requireAdmin,
  h(async (req, res) => {
    const body = req.body ?? {}
    const id = newId()
    await draftInsertItem('notices', { id, ...pick(body, NOTICE_KEYS) })
    ok(res, { id, draft: true })
  }),
)

contentDraftRouter.delete(
  '/notices/:id',
  requireAdmin,
  h(async (req, res) => {
    await draftDeleteItem('notices', String(req.params.id))
    ok(res, { ok: true, draft: true })
  }),
)

contentDraftRouter.patch(
  '/comic-cons/:id',
  requireAdmin,
  h(async (req, res) => {
    await draftPatchItem('comicCons', String(req.params.id), pick(req.body ?? {}, COMIC_KEYS))
    ok(res, { ok: true, draft: true })
  }),
)

contentDraftRouter.post(
  '/comic-cons',
  requireAdmin,
  h(async (req, res) => {
    const body = req.body ?? {}
    const id = newId()
    await draftInsertItem('comicCons', { id, ...pick(body, COMIC_KEYS) })
    ok(res, { id, draft: true })
  }),
)

contentDraftRouter.delete(
  '/comic-cons/:id',
  requireAdmin,
  h(async (req, res) => {
    await draftDeleteItem('comicCons', String(req.params.id))
    ok(res, { ok: true, draft: true })
  }),
)

contentDraftRouter.put(
  '/texts',
  requireAdmin,
  h(async (req, res) => {
    const key = String(req.query.key ?? '')
    if (!/^[a-z0-9._-]{1,40}$/.test(key)) throw ApiError.badRequest('key 不合法', 'BAD_KEY')
    await draftSetText(key, String(req.body?.value ?? ''))
    ok(res, { ok: true, draft: true })
  }),
)

contentDraftRouter.put(
  '/studio',
  requireAdmin,
  h(async (req, res) => {
    await draftSetStudio(toCamel(req.body ?? {}))
    ok(res, { ok: true, draft: true })
  }),
)

/** 草稿态：整块写「营业与规则」 */
contentDraftRouter.put(
  '/settings',
  requireAdmin,
  h(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>
    const rules: { businessHours?: Record<string, unknown>; payment?: Record<string, unknown>; policies?: Record<string, string> } = {}
    if (body.businessHours && typeof body.businessHours === 'object') rules.businessHours = body.businessHours as Record<string, unknown>
    if (body.payment && typeof body.payment === 'object') rules.payment = body.payment as Record<string, unknown>
    if (body.policies && typeof body.policies === 'object') {
      const policies: Record<string, string> = {}
      for (const [k, v] of Object.entries(body.policies as Record<string, unknown>)) policies[k] = String(v ?? '')
      rules.policies = policies
    }
    await draftSetRules(rules)
    ok(res, { ok: true, draft: true })
  }),
)

/**
 * 设备用量原始数据：只给原料，不算结论。
 *
 * 为什么不在服务端算收益：三种口径（按次数/按原值/按时长）结论互相矛盾，
 * 让摄影师自己切换才是对的；本地算也避免经营数据出浏览器。
 */
adminContentRouter.get(
  '/equipment/usage',
  // 台账是干活的东西，每个摄影师都要能看；金额由前端按 finance:read 隐藏
  requireMerchant,
  h(async (req, res) => {
    const from = String(req.query.from ?? '').trim()
    const to = String(req.query.to ?? '').trim()
    const where: string[] = ["o.status <> 'cancelled'"]
    const params: unknown[] = []
    if (isDate(from)) {
      where.push('o.scheduled_date >= ?')
      params.push(from)
    }
    if (isDate(to)) {
      where.push('o.scheduled_date <= ?')
      params.push(to)
    }
    const rows = await query<Record<string, unknown>>(
      `SELECT u.equipment_id, u.role, o.id AS order_id, o.scheduled_date,
              o.total_amount, o.paid_amount,
              COALESCE(o.duration_min, 120) AS duration_min
         FROM equipment_usage u
         JOIN orders o ON o.id = u.order_id
        WHERE ${where.join(' AND ')}
        ORDER BY o.scheduled_date DESC`,
      params,
    )
    const equipment = await query<Record<string, unknown>>('SELECT * FROM equipment WHERE tenant_id = ? ORDER BY category, sort, id', [tenantId()])
    ok(res, {
      equipment: equipment.map((row) => mapEquipment(row)),
      usage: rows.map((r) => ({
        equipmentId: r.equipment_id,
        role: r.role,
        orderId: r.order_id,
        date: String(r.scheduled_date).slice(0, 10),
        totalAmount: Number(r.total_amount),
        paidAmount: Number(r.paid_amount),
        durationMin: Number(r.duration_min),
      })),
      demoOrders: Number(
        (await one<{ n: number }>('SELECT COUNT(*) AS n FROM orders WHERE is_demo = 1'))?.n ?? 0,
      ),
    })
  }),
)

function mapEquipment(r: Record<string, unknown>) {
  return {
    id: r.id,
    name: r.name,
    category: r.category,
    status: r.status ?? 'in_use',
    statusNote: r.status_note ?? null,
    brand: r.brand,
    icon: r.icon,
    sort: Number(r.sort),
    purchasePrice: r.purchase_price == null ? null : Number(r.purchase_price),
    purchasedAt: r.purchased_at == null ? null : String(r.purchased_at).slice(0, 10),
    expectMonths: r.expect_months == null ? null : Number(r.expect_months),
    maintenanceCost: r.maintenance_cost == null ? 0 : Number(r.maintenance_cost),
    retiredAt: r.retired_at == null ? null : String(r.retired_at).slice(0, 10),
  }
}
