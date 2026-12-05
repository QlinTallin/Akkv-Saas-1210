import type { PoolConnection } from 'mysql2/promise'
import { query, exec, tx, one } from '../db'

/**
 * 可编辑内容的"整包"形态
 *
 * 这一份结构同时用于三处：草稿、版本快照、发布时写库。
 * 三处用同一份结构，才不会出现"草稿里有的字段发布时漏了"。
 */
/** 版本历史保留条数（回滚够用就行，别无限涨） */
const VERSION_KEEP = 3

export interface ContentPayload {
  studio: Record<string, string | number | null>
  /** 营业与规则：营业时间 / 支付与定金 / 政策文案，存在 settings 表的三行 JSON 里 */
  settings: {
    businessHours?: Record<string, unknown>
    payment?: Record<string, unknown>
    policies?: Record<string, string>
  }
  texts: Record<string, string>
  packages: Array<{
    id: string
    name: string
    description: string
    price: number
    priceXiaqi: number | null
    durationMin: number
    bufferMin: number
    retouchCount: number | null
    active: number
  }>
  partners: Array<{ id: string; name: string; category: string; icon: string | null; logoUrl: string | null; sort: number }>
  notices: Array<{ id: string; title: string; content: string; pinned: number }>
  comicCons: Array<{
    id: string
    name: string
    startDate: string
    endDate: string
    location: string | null
    coverUrl: string | null
  }>
}

type Row = Record<string, unknown>

/** 从库里读出一份完整的可编辑内容（发布快照与草稿对比都用它） */
export async function readContent(conn?: PoolConnection): Promise<ContentPayload> {
  const run = <T = Row>(sql: string, params: unknown[] = []) =>
    conn ? conn.query(sql, params).then(([r]) => r as unknown as T[]) : query<T>(sql, params)

  const pkgRows = await run(
    'SELECT id, name, description, price, price_xiaqi, duration_min, buffer_min, retouch_count, active FROM packages ORDER BY sort, id',
  )
  const partnerRows = await run('SELECT id, name, category, icon, logo_url, sort FROM partners ORDER BY sort, id')
  const noticeRows = await run('SELECT id, title, content, pinned FROM notices ORDER BY pinned DESC, published_at DESC')
  const comicRows = await run(
    'SELECT id, name, start_date, end_date, location, cover_url FROM comic_cons ORDER BY start_date',
  )
  const textRows = await run('SELECT k, v FROM texts')
  const studioSetting = await run("SELECT v FROM settings WHERE k = 'studio'")
  const ruleRows = await run("SELECT k, v FROM settings WHERE k IN ('businessHours','payment','policies')")
  const ruleSettings: ContentPayload['settings'] = {}
  for (const row of ruleRows) {
    const key = String(row.k) as 'businessHours' | 'payment' | 'policies'
    const parsed = safeJson(String(row.v ?? '{}'))
    if (key === 'policies') {
      const policies: Record<string, string> = {}
      for (const [k, v] of Object.entries(parsed)) policies[k] = String(v ?? '')
      ruleSettings.policies = policies
    } else {
      ruleSettings[key] = parsed
    }
  }

  const texts: Record<string, string> = {}
  for (const row of textRows) texts[String(row.k)] = String(row.v ?? '')

  const studioJson: Record<string, unknown> = studioSetting.length ? safeJson(String(studioSetting[0].v)) : {}
  const studio: Record<string, string | number | null> = {}
  for (const [k, v] of Object.entries(texts)) {
    if (k.startsWith('studio.')) studio[k.slice(7)] = v
  }
  for (const k of ['foundedYear', 'families', 'rating']) {
    if (studioJson[k] !== undefined) studio[k] = studioJson[k] as number
  }

  return {
    studio,
    settings: ruleSettings,
    texts,
    packages: pkgRows.map((r) => ({
      id: String(r.id),
      name: String(r.name ?? ''),
      description: String(r.description ?? ''),
      price: Number(r.price ?? 0),
      priceXiaqi: r.price_xiaqi === null ? null : Number(r.price_xiaqi),
      durationMin: Number(r.duration_min ?? 120),
      bufferMin: Number(r.buffer_min ?? 30),
      retouchCount: r.retouch_count === null ? null : Number(r.retouch_count),
      active: Number(r.active ?? 1),
    })),
    partners: partnerRows.map((r) => ({
      id: String(r.id),
      name: String(r.name ?? ''),
      category: String(r.category ?? ''),
      icon: r.icon === null ? null : String(r.icon),
      logoUrl: r.logo_url === null ? null : String(r.logo_url),
      sort: Number(r.sort ?? 0),
    })),
    notices: noticeRows.map((r) => ({
      id: String(r.id),
      title: String(r.title ?? ''),
      content: String(r.content ?? ''),
      pinned: Number(r.pinned ?? 0),
    })),
    comicCons: comicRows.map((r) => ({
      id: String(r.id),
      name: String(r.name ?? ''),
      startDate: toDate(r.start_date),
      endDate: toDate(r.end_date),
      location: r.location === null ? null : String(r.location),
      coverUrl: r.cover_url === null ? null : String(r.cover_url),
    })),
  }
}

/**
 * 把一份内容写进库（发布与回滚共用）
 *
 * 注意：只在事务里调用。半套写入 = 客户看到不一致的页面，比不发布更糟。
 */
export async function applyContent(conn: PoolConnection, payload: ContentPayload): Promise<void> {
  for (const p of payload.packages ?? []) {
    await conn.query(
      `UPDATE packages SET name = ?, description = ?, price = ?, price_xiaqi = ?, duration_min = ?,
              buffer_min = ?, retouch_count = ?, active = ? WHERE id = ?`,
      [p.name, p.description, p.price, p.priceXiaqi, p.durationMin, p.bufferMin, p.retouchCount, p.active, p.id],
    )
  }
  for (const p of payload.partners ?? []) {
    await conn.query('UPDATE partners SET name = ?, category = ?, icon = ?, logo_url = ?, sort = ? WHERE id = ?', [
      p.name,
      p.category,
      p.icon,
      p.logoUrl,
      p.sort,
      p.id,
    ])
  }
  for (const n of payload.notices ?? []) {
    await conn.query('UPDATE notices SET title = ?, content = ?, pinned = ? WHERE id = ?', [
      n.title,
      n.content,
      n.pinned,
      n.id,
    ])
  }
  for (const c of payload.comicCons ?? []) {
    // 用 upsert 而不是纯 UPDATE：草稿里「新增漫展」的 id 在业务表里还不存在，
    // 只 UPDATE 的话发布后这条会凭空消失（客户永远看不到新展）。
    // 已有的 id 走 ON DUPLICATE KEY UPDATE，字段范围与原来的 UPDATE 完全一致。
    await conn.query(
      `INSERT INTO comic_cons (id, name, start_date, end_date, location, cover_url)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), start_date = VALUES(start_date),
               end_date = VALUES(end_date), location = VALUES(location), cover_url = VALUES(cover_url)`,
      [c.id, c.name, c.startDate, c.endDate, c.location, c.coverUrl],
    )
  }
  for (const [k, v] of Object.entries(payload.texts ?? {})) {
    await conn.query('INSERT INTO texts (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [k, String(v)])
  }

  for (const key of ['businessHours', 'payment', 'policies'] as const) {
    const value = (payload.settings ?? {})[key]
    if (value === undefined) continue
    await conn.query(
      `INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)`,
      [key, JSON.stringify(value)],
    )
  }

  // studio 的数字字段存在 settings.studio 这个 JSON 里，文字字段在 texts.studio.*
  const { foundedYear, families, rating } = (payload.studio ?? {}) as Record<string, unknown>
  if (foundedYear !== undefined || families !== undefined || rating !== undefined) {
    const cur = await one<{ v: string }>(`SELECT v FROM settings WHERE k = 'studio'`)
    const merged = { ...(cur ? safeJson(cur.v) : {}), foundedYear, families, rating }
    await conn.query(
      `INSERT INTO settings (k, v) VALUES ('studio', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)`,
      [JSON.stringify(merged)],
    )
  }
}

export async function saveDraft(payload: ContentPayload, userId?: string): Promise<void> {
  await exec(
    `INSERT INTO content_drafts (id, payload, updated_by, updated_at) VALUES (1, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE payload = VALUES(payload), updated_by = VALUES(updated_by), updated_at = NOW()`,
    [JSON.stringify(payload), userId ?? null],
  )
}

export async function loadDraft(): Promise<{ payload: ContentPayload; updatedAt: string } | null> {
  const row = await one<{ payload: string; updated_at: string }>('SELECT payload, updated_at FROM content_drafts WHERE id = 1')
  if (!row) return null
  return { payload: safeJson(row.payload) as unknown as ContentPayload, updatedAt: row.updated_at }
}

export async function clearDraft(): Promise<void> {
  await exec('DELETE FROM content_drafts WHERE id = 1')
}

/**
 * 发布：事务内 写库 → 快照 → 版本号 +1 → 清草稿
 *
 * 快照存的是"写完之后库里实际长什么样"，不是草稿本身 ——
 * 这样回滚才是"回到那一刻的线上状态"，而不是回到一份可能被改过的草稿。
 */
export async function publishDraft(note: string | undefined, userId?: string): Promise<{ version: number }> {
  return tx(async (conn) => {
    const draft = await loadDraft()
    if (!draft) throw Object.assign(new Error('没有待发布的草稿'), { status: 400, code: 'NO_DRAFT' })

    await applyContent(conn, draft.payload)
    const snapshot = await readContent(conn)
    const last = await conn
      .query('SELECT MAX(version) AS v FROM content_versions')
      .then(([rows]) => Number((rows as unknown as Array<{ v: number | null }>)[0]?.v ?? 0))
    const version = last + 1
    await conn.query('INSERT INTO content_versions (version, payload, note, created_by) VALUES (?, ?, ?, ?)', [
      version,
      JSON.stringify(snapshot),
      note ?? null,
      userId ?? null,
    ])
    await conn.query('DELETE FROM content_drafts WHERE id = 1')
    // 只留最近 KEEP 个版本：回滚是"救急"用的，攒几十个版本既占存储也没人翻
    await conn.query(
      `DELETE FROM content_versions
        WHERE version NOT IN (SELECT version FROM (
          SELECT version FROM content_versions ORDER BY version DESC LIMIT ${VERSION_KEEP}
        ) AS keep_rows)`,
    )
    return { version }
  })
}

export async function listVersions(limit = 30): Promise<Array<{ version: number; note: string | null; createdAt: string }>> {
  return query(
    'SELECT version, note, created_at AS createdAt FROM content_versions ORDER BY version DESC LIMIT ?',
    [limit],
  )
}

/** 回滚不做"直接生效"：把旧版本灌回草稿，让人先看再决定发布 */
export async function restoreToDraft(version: number): Promise<ContentPayload> {
  const row = await one<{ payload: string }>('SELECT payload FROM content_versions WHERE version = ?', [version])
  if (!row) throw Object.assign(new Error('版本不存在'), { status: 404, code: 'VERSION_NOT_FOUND' })
  const payload = safeJson(row.payload) as unknown as ContentPayload
  await saveDraft(payload)
  return payload
}

function safeJson(text: string): Record<string, unknown> {
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

function toDate(v: unknown): string {
  if (typeof v === 'string') return v.slice(0, 10)
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  return String(v ?? '').slice(0, 10)
}

/** 直接给"当前线上内容"拍一版快照（不改任何东西），用于发版前留个还原点 */
export async function snapshotCurrent(note: string | undefined, userId?: string): Promise<{ version: number }> {
  return tx(async (conn) => {
    const snapshot = await readContent(conn)
    const last = await conn
      .query('SELECT MAX(version) AS v FROM content_versions')
      .then(([rows]) => Number((rows as unknown as Array<{ v: number | null }>)[0]?.v ?? 0))
    const version = last + 1
    await conn.query('INSERT INTO content_versions (version, payload, note, created_by) VALUES (?, ?, ?, ?)', [
      version,
      JSON.stringify(snapshot),
      note ?? null,
      userId ?? null,
    ])
    return { version }
  })
}

/* ------------------------------------------------------- 草稿态下的局部修改 */

type DraftKind = 'packages' | 'partners' | 'notices' | 'comicCons'

async function withDraft<T>(fn: (payload: ContentPayload) => T): Promise<T> {
  const current = await loadDraft()
  const payload = current ? current.payload : await readContent()
  const result = fn(payload)
  await saveDraft(payload)
  return result
}

export async function draftPatchItem(kind: DraftKind, id: string, patch: Record<string, unknown>): Promise<void> {
  await withDraft((payload) => {
    const list = payload[kind] as Array<Record<string, unknown>>
    const item = list.find((x) => x.id === id)
    if (!item) throw Object.assign(new Error('这条内容不存在，先刷新'), { status: 404, code: 'NOT_FOUND' })
    Object.assign(item, patch)
  })
}

export async function draftInsertItem(kind: DraftKind, item: Record<string, unknown> & { id?: string }): Promise<string> {
  const id = String(item.id ?? '')
  await withDraft((payload) => {
    const list = payload[kind] as Array<Record<string, unknown>>
    if (id && list.some((x) => x.id === id)) return
    list.push(item)
  })
  return id
}

export async function draftDeleteItem(kind: DraftKind, id: string): Promise<void> {
  await withDraft((payload) => {
    const list = payload[kind] as Array<Record<string, unknown>>
    const idx = list.findIndex((x) => x.id === id)
    if (idx >= 0) list.splice(idx, 1)
  })
}

export async function draftSetText(key: string, value: string): Promise<void> {
  await withDraft((payload) => {
    payload.texts[key] = value
  })
}

export async function draftSetStudio(patch: Record<string, unknown>): Promise<void> {
  await withDraft((payload) => {
    const next: Record<string, string | number | null> = { ...payload.studio }
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || typeof v === 'string' || typeof v === 'number') next[k] = v
    }
    payload.studio = next
  })
}

/** 草稿态下整块替换"营业与规则"（营业时间/支付/政策），这三个都是小对象，整体替换比逐字段合并清楚 */
export async function draftSetRules(rules: ContentPayload['settings']): Promise<void> {
  await withDraft((payload) => {
    payload.settings = { ...(payload.settings ?? {}), ...rules }
  })
}
