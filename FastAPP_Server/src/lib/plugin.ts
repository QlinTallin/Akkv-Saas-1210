/**
 * LrC 插件桥 —— 给桌面端「一次取完」的紧凑包，以及给 Lua 插件用的纯文本行协议。
 *
 * 为什么要有纯文本行协议：Lightroom Classic 的 Lua 沙箱里**没有 JSON 库**，
 * 手写 JSON parser 既容易错又没必要。所以桌面桥把同一份数据用 `?format=lines`
 * 再吐一遍：一行一条记录，字段用 TAB 分隔，Lua 端 `gmatch("[^\t]+")` 就能拆。
 * 所有字段在序列化前会把 TAB / 换行替换成空格，保证行协议不会被数据破坏。
 *
 * 本文件只放纯函数，方便无数据库环境跑单测。
 */
import type { ApiOrder } from './mappers'

/** 行协议版本，插件端发现不认识的版本可以提示"桌面端版本太旧" */
export const PLUGIN_LINES_VERSION = '1'

/** 客户意见最多带多少条（插件里只是给摄影师瞄一眼） */
export const PLUGIN_MESSAGE_LIMIT = 20

/** 取 URL 的 basename：去掉 query / hash / 目录，并做一次 URL 解码 */
export function urlBasename(url: string): string {
  let p = String(url ?? '')
  const q = p.indexOf('?')
  if (q >= 0) p = p.slice(0, q)
  const h = p.indexOf('#')
  if (h >= 0) p = p.slice(0, h)
  const slash = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  if (slash >= 0) p = p.slice(slash + 1)
  try {
    return decodeURIComponent(p).trim()
  } catch {
    return p.trim()
  }
}

/**
 * order_files 行 → 与 LrC 本地文件比对用的文件名。
 *
 * 优先 fs_name（上传时的原始文件名）；老数据没有 fs_name（024 迁移前落库的行）
 * 就回退到 url 的 basename —— 对象存储 key 的最后一段就是带扩展名的原文件名。
 * 两者都空才回退业务展示名 name，最后兜底空串（调用方过滤掉）。
 */
export function pluginFsName(row: {
  fs_name?: string | null
  url?: string | null
  name?: string | null
}): string {
  const direct = String(row.fs_name ?? '').trim()
  if (direct) return direct
  const fromUrl = urlBasename(String(row.url ?? ''))
  if (fromUrl) return fromUrl
  return String(row.name ?? '').trim()
}

// ------------------------------------------------------------ lines 协议

/** 单条记录：type + 若干字段。字段里的控制符会被替换，避免把一行拆坏。 */
export interface LineRecord {
  type: string
  fields: Array<string | number | null | undefined>
}

function cleanField(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? '' : String(v)
  // 空字段让 Lua 端 gmatch("[^\t]+") 会跳过，所以统一用 "-" 占位
  const flat = s.replace(/[\t\r\n]+/g, ' ').trim()
  return flat || '-'
}

/**
 * 序列化成纯文本行协议：
 *   qtna-lines\t<version>
 *   order\t<id>\t<orderNo>\t<customer>\t<statusText>\t<package>\t<date> <start>-<end>\t<photographer>
 *   msg\t<createdAt>\t<stageText>\t<senderText>\t<body>
 *   file\t<fsName>\t<kind>\t<url>
 *   pick\t<fileName>
 *   count\t<type>\t<n>
 *   end
 *
 * 这样插件端按行首 type 分发即可，不需要知道字段顺序以外的结构。
 */
export function toPluginLines(records: LineRecord[]): string {
  const lines: string[] = [`qtna-lines\t${PLUGIN_LINES_VERSION}`]
  const counts = new Map<string, number>()
  for (const r of records) {
    counts.set(r.type, (counts.get(r.type) ?? 0) + 1)
    lines.push([r.type, ...r.fields.map(cleanField)].join('\t'))
  }
  for (const [type, n] of counts) lines.push(['count', type, n].join('\t'))
  lines.push('end')
  return lines.join('\n') + '\n'
}

// ------------------------------------------------------------ 紧凑包组装

export interface PluginFile {
  /** 与 LrC 本地文件名匹配用（原始文件名） */
  fsName: string
  url: string
  kind: string
}

export interface PluginSelections {
  /** 客户已选中的文件名（小程序里点"选中"的） */
  picked: string[]
}

export interface PluginMessage {
  createdAt: string
  stage: string
  sender: string
  body: string
}

export interface PluginBundle {
  version: number
  order: {
    id: string
    orderNo: string
    customer: string
    status: string
    statusText: string
    packageName: string
    scheduledDate: string
    slotStart: string
    slotEnd: string
    photographer: string
  }
  files: PluginFile[]
  selections: PluginSelections
  messages: PluginMessage[]
  /**
   * 拍摄计划图（order_files.kind = 'plan'）。0.1.8 PS 面板右栏用；
   * 老插件忽略未知字段，所以是纯追加字段，不改任何已有语义。
   */
  planFiles?: PluginPlanFile[]
  /** 拍摄计划的文字要点（order_plans.note，优先商家 studio_plan，其次客户 client_brief）。 */
  planNote?: string
}

/** 计划图：给面板展示用的展示名 + 可访问地址 */
export interface PluginPlanFile {
  name: string
  url: string
}

export interface PluginPlanRowLike {
  kind: string | null
  note: string | null
}

export interface PluginFileRowLike {
  fs_name?: string | null
  name?: string | null
  url: string | null
  kind: string
}

export interface PluginMessageRowLike {
  stage: string | null
  sender: string | null
  body: string | null
  created_at: unknown
}

/**
 * 把一单拼成插件紧凑包。params 都是已经从库里查出来的原始行，
 * 本函数不做 IO，只做形状收拾，方便单测。
 */
export function buildPluginBundle(params: {
  order: ApiOrder
  statusText: string
  customerName: string
  files: PluginFileRowLike[]
  picked: Array<string | null | undefined>
  messages: PluginMessageRowLike[]
  /** order_plans 行（可空）；只读，用来带出计划文字要点 */
  plans?: PluginPlanRowLike[]
}): PluginBundle {
  const o = params.order
  const files: PluginFile[] = []
  const planFiles: PluginPlanFile[] = []
  for (const f of params.files) {
    const fsName = pluginFsName(f)
    if (!fsName) continue
    const kind = String(f.kind ?? 'other')
    files.push({ fsName, url: String(f.url ?? ''), kind })
    if (kind === 'plan') {
      planFiles.push({ name: String(f.name ?? '').trim() || fsName, url: String(f.url ?? '') })
    }
  }
  /* 计划文字：商家排产（studio_plan）优先，没写再看客户简报（client_brief） */
  let planNote = ''
  const plans = params.plans ?? []
  const planByKind = (kind: string): string => {
    const hit = plans.find((p) => String(p.kind ?? '') === kind)
    return hit ? String(hit.note ?? '').trim() : ''
  }
  planNote = planByKind('studio_plan') || planByKind('client_brief')
  const picked: string[] = []
  for (const p of params.picked) {
    const name = String(p ?? '').trim()
    if (name) picked.push(name)
  }
  const messages: PluginMessage[] = params.messages.map((m) => ({
    createdAt: String(m.created_at ?? ''),
    stage: String(m.stage ?? ''),
    sender: String(m.sender ?? ''),
    body: String(m.body ?? ''),
  }))
  return {
    version: 1,
    order: {
      id: o.id,
      orderNo: o.orderNo,
      customer: params.customerName,
      status: o.status,
      statusText: params.statusText,
      packageName: o.packageName,
      scheduledDate: String(o.scheduledDate ?? ''),
      slotStart: String(o.slotStart ?? ''),
      slotEnd: String(o.slotEnd ?? ''),
      photographer: String(o.photographer ?? ''),
    },
    files,
    selections: { picked },
    messages,
    planFiles,
    planNote,
  }
}

/** 插件「今日订单」列表 → 行记录。字段顺序与单条 order 记录保持一致。 */
export function pluginOrderListToRecords(
  orders: ApiOrder[],
  statusLabel: (status: string) => string,
): LineRecord[] {
  return orders.map((o) => ({
    type: 'order',
    fields: [
      o.id,
      o.orderNo,
      String(o.contactName ?? ''),
      statusLabel(String(o.status ?? '')),
      String(o.packageName ?? ''),
      String(o.scheduledDate ?? ''),
      `${String(o.slotStart ?? '')}-${String(o.slotEnd ?? '')}`,
      String(o.photographer ?? ''),
    ],
  }))
}

/** 紧凑包 → 行记录（顺序即插件端读取顺序：先订单头，再意见，再文件，再已选） */
export function pluginBundleToRecords(bundle: PluginBundle): LineRecord[] {
  const records: LineRecord[] = [
    {
      type: 'order',
      fields: [
        bundle.order.id,
        bundle.order.orderNo,
        bundle.order.customer,
        bundle.order.statusText,
        bundle.order.packageName,
        bundle.order.scheduledDate,
        `${bundle.order.slotStart}-${bundle.order.slotEnd}`,
        bundle.order.photographer,
      ],
    },
  ]
  for (const m of bundle.messages) {
    records.push({ type: 'msg', fields: [m.createdAt, m.stage, m.sender, m.body] })
  }
  for (const f of bundle.files) records.push({ type: 'file', fields: [f.fsName, f.kind, f.url] })
  for (const name of bundle.selections.picked) records.push({ type: 'pick', fields: [name] })
  return records
}

/** LrC 面板「全部 / 近 7 天 / 今天」三种相对视图。 */
export type PluginOrderFilter = 'today' | 'all' | 'recent7'

const PLUGIN_FILTERS: readonly PluginOrderFilter[] = ['today', 'all', 'recent7']
const PLUGIN_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
/** 相对视图默认条数（面板一屏最多 40 行）。 */
export const PLUGIN_ORDER_LIMIT_DEFAULT = 40
/** 显式 limit 上限，防止插件/桥拉爆后端。 */
export const PLUGIN_ORDER_LIMIT_MAX = 100

export interface OrderListQuery {
  /** 有值时按拍摄日期精确过滤（优先级高于 filter）。 */
  date?: string
  /** 相对视图（today/recent7 用 CURDATE() 由数据库算，避免桌面端时区问题）。 */
  filter?: PluginOrderFilter
  limit: number
}

/**
 * 解析管理员订单列表的筛选参数。只认白名单，非法值一律忽略（不抛错），
 * 这样旧调用方（后台管理页只传 date/status）行为完全不变。
 */
export function parseOrderListQuery(query: {
  date?: unknown
  filter?: unknown
  limit?: unknown
}): OrderListQuery {
  const out: OrderListQuery = { limit: 300 }
  const date = typeof query.date === 'string' ? query.date.trim() : ''
  const filter = typeof query.filter === 'string' ? query.filter.trim() : ''

  if (PLUGIN_DATE_RE.test(date)) {
    out.date = date
  } else if ((PLUGIN_FILTERS as readonly string[]).includes(filter)) {
    out.filter = filter as PluginOrderFilter
    out.limit = PLUGIN_ORDER_LIMIT_DEFAULT
  }

  const raw = typeof query.limit === 'string' ? Number(query.limit) : typeof query.limit === 'number' ? query.limit : Number.NaN
  if (Number.isFinite(raw) && raw >= 1) {
    out.limit = Math.min(PLUGIN_ORDER_LIMIT_MAX, Math.floor(raw))
  }
  return out
}
