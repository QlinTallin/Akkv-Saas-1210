import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Icon, type IconName } from '../icons/Icon'
import {
  api,
  ApiError,
  type AdminComicCon,
  type AdminContent,
  type AdminNotice,
  type AdminPackage,
  type AdminPartner,
  type ContentDraftState,
  type ContentVersion,
  CONTENT_CHANGED,
} from '../api'
import { Badge, Button, Card, Empty, Field, yuan } from '../ui'
import { issuePreviewCode, PREVIEW_BASE, setContentDraftMode } from '../api'
import Studio from './Studio'

type Tab = 'packages' | 'comics' | 'notices' | 'partners' | 'studio' | 'rules'


/**
 * 把草稿叠到已发布数据上
 *
 * 不叠加的话，草稿改动写完就"看不见"了 —— 表格还是库里的旧值，
 * 人会以为没保存成功，然后重复改。只叠可编辑字段，其余（id/创建时间/统计）仍用库里的。
 */
function mergeDraft(data: AdminContent, draft: unknown): AdminContent {
  const p = draft as {
    packages?: Array<Record<string, unknown>>
    partners?: Array<Record<string, unknown>>
    notices?: Array<Record<string, unknown>>
    comicCons?: Array<Record<string, unknown>>
  } | null
  if (!p) return data

  const byId = <T extends { id: string }>(list: T[], pick: (src: Record<string, unknown>, base: T) => T, draftList?: Array<Record<string, unknown>>) => {
    if (!draftList) return list
    const out = list.map((base) => {
      const d = draftList.find((x) => x.id === base.id)
      return d ? pick(d, base) : base
    })
    return out
  }

  return {
    ...data,
    packages: byId(data.packages, (d, base) => ({
      ...base,
      name: String(d.name ?? base.name),
      description: String(d.description ?? base.description),
      price: Number(d.price ?? base.price),
      price_xiaqi: d.priceXiaqi === undefined ? base.price_xiaqi : (d.priceXiaqi as number | null),
      duration_min: Number(d.durationMin ?? base.duration_min),
      buffer_min: Number(d.bufferMin ?? base.buffer_min),
      retouch_count: d.retouchCount === undefined ? base.retouch_count : (d.retouchCount as number | null),
      active: Number(d.active ?? base.active),
    }), p.packages),
    partners: byId(data.partners, (d, base) => ({
      ...base,
      name: String(d.name ?? base.name),
      category: String(d.category ?? base.category),
      icon: d.icon === undefined ? base.icon : (d.icon as string | null),
      logo_url: d.logoUrl === undefined ? base.logo_url : (d.logoUrl as string | null),
    }), p.partners),
    notices: byId(data.notices, (d, base) => ({
      ...base,
      title: String(d.title ?? base.title),
      content: String(d.content ?? base.content),
      pinned: Number(d.pinned ?? base.pinned),
    }), p.notices),
    comicCons: byId(data.comicCons, (d, base) => ({
      ...base,
      name: String(d.name ?? base.name),
      start_date: String(d.startDate ?? base.start_date),
      end_date: String(d.endDate ?? base.end_date),
      location: d.location === undefined ? base.location : ((d.location as string | null) ?? ''),
    }), p.comicCons),
  }
}

/**
 * 小程序内容
 *
 * 这一页改的东西客户在小程序上立刻能看到，所以每处修改都立刻提交、立刻回读，
 * 不做"先攒着最后统一保存"——攒着的那种一旦关掉浏览器就全丢了。
 */
export default function Content() {
  const [tab, setTab] = useState<Tab>('studio')
  const [data, setData] = useState<AdminContent | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [versions, setVersions] = useState<ContentVersion[]>([])
  const [draftState, setDraftState] = useState<ContentDraftState | null>(null)
  // 改完自动上线：开着时，任何草稿保存后 1.2 秒自动发一版。
  // 对"一个人就是运营"的工作室，草稿→发布两步其实多余；但团队里多人改内容时又必须留闸门。
  const [autoPub, setAutoPub] = useState(() => localStorage.getItem('fastapp.autopublish') === '1')
  const [previewKey, setPreviewKey] = useState(0)
  // 一次性预览码（5 分钟、只能消费一次）；iframe 用它换页面，URL 里不放长期 JWT
  const [previewCode, setPreviewCode] = useState('')
  const [previewReady, setPreviewReady] = useState<boolean | null>(null)

  // H5 包是否已经部署到服务端（没部署时 iframe 会显示一段 JSON 404，不如直接给提示）
  useEffect(() => {
    let alive = true
    fetch(`${PREVIEW_BASE}/static/preview/health`)
      .then((r) => (r.ok ? r.json() : { data: { ready: false } }))
      .then((b) => alive && setPreviewReady(Boolean(b?.data?.ready)))
      .catch(() => alive && setPreviewReady(false))
    return () => {
      alive = false
    }
  }, [])

  // 真 H5 预览：服务端把 H5 包吐出来时注入一段脚本，给页面里的请求加 x-preview-token 头；
  // /api/site 看到这个头就把草稿覆盖上去 —— 所以"改哪看哪"，不用先发版。
  //
  // URL 里只放「一次性预览码」：先 POST /api/preview/session 用登录态换码（TTL 5 分钟，
  // 只能消费一次），因此每次刷新（previewKey 变化）都重新换一个。
  // 30 天有效的后台 JWT 不再出现在 iframe src / 浏览器历史 / 代理日志里。
  useEffect(() => {
    if (!previewReady) return
    let alive = true
    void issuePreviewCode()
      .then((code) => {
        if (alive) setPreviewCode(code)
      })
      .catch(() => {
        if (alive) setPreviewCode('')
      })
    return () => {
      alive = false
    }
  }, [previewReady, previewKey])

  const previewUrl = previewCode
    ? `${PREVIEW_BASE}/api/preview/page?code=${encodeURIComponent(previewCode)}&k=${previewKey}`
    : ''

  // 任何内容改动（文案、套餐、漫展、公告、发版、回滚）都会广播一次，
  // 这里防抖 500ms 后自动刷 iframe —— 否则"改完还得手动点刷新"，预览就没意义了。
  useEffect(() => {
    let timer: number | undefined
    const onChanged = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        setPreviewKey((k) => k + 1)
        setNotice('预览已更新')
        // 保存草稿后，顶部那条"有未发布的改动"必须立刻变，否则得退出重进才知道
        void api
          .adminContentDraft()
          .then((d) => setDraftState(d))
          .catch(() => undefined)
        void api
          .adminContentVersions()
          .then((v) => setVersions(v))
          .catch(() => undefined)
        if (localStorage.getItem('fastapp.autopublish') === '1') {
          void api
            .publishContent('自动上线')
            .then((r) => setNotice(`已自动发布 v${r.version}`))
            .catch(() => setNotice('自动发布失败，草稿还在，可手动点发布'))
        }
      }, 500)
    }
    window.addEventListener(CONTENT_CHANGED, onChanged)
    return () => {
      window.removeEventListener(CONTENT_CHANGED, onChanged)
      window.clearTimeout(timer)
    }
  }, [])

  async function reload() {
    setError('')
    try {
      const [content, vers, draft] = await Promise.all([
        api.adminContent(),
        api.adminContentVersions(),
        api.adminContentDraft(),
      ])
      setData(content)
      setVersions(vers)
      setDraftState(draft)
    } catch (e) {
      setError(messageOf(e))
    }
  }

  useEffect(() => {
    void reload()
  }, [])

  // 这几个 tab 的改动先进草稿，点「发布草稿」才生效。
  // 0.6.9：营业与规则（营业时间/定金/预约须知）也搬进了「门店与文案」，
  // 它的保存接口 /api/admin/settings 会被 ep() 改写到 content/draft/settings，同样走草稿。
  useEffect(() => {
    const draftable = true
    setContentDraftMode(draftable)
    return () => setContentDraftMode(false)
  }, [tab])

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
      setNotice(done)
      await reload()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  const shown = data ? mergeDraft(data, draftState?.draft) : null
  const studio = shown?.studio
  const heroPhoto = shown?.photos.find((x) => x.hero === 1) ?? data?.photos[0]
  const counts = {
    packages: shown?.packages.length ?? 0,
    comics: shown?.comicCons.length ?? 0,
    partners: shown?.partners.length ?? 0,
    texts: shown ? Object.keys(shown.texts).length : 0,
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">小程序内容</h1>
          <p className="page-desc">
            这一页改的东西客户立刻能看到 —— 没有草稿、没有版本，保存即生效。价格填元，时长填分钟（它决定客户能选哪些时段）。
          </p>
        </div>
        <div className="toolbar">
          <Button onClick={() => void reload()} loading={busy}>
            刷新
          </Button>
        </div>
      </div>

      {error ? <p className="error-text">{error}</p> : null}
      {notice ? <p className="ok-text">{notice}</p> : null}

      <section className="banner">
        <div className="banner-main">
          <i className="banner-dot" />
          <div>
            <b>{draftState?.draft ? '有未发布的草稿' : '线上运行中'}</b>
            <span>
              {draftState?.draft
                ? '所有改动只存在草稿里，客户看不到 —— 确认后点右栏「发布草稿」。'
                : '这一页的改动都先进草稿：保存后客户仍看旧内容，直到你点「发布草稿」。'}
            </span>
          </div>
        </div>
        <div className="banner-stats">
          <div>
            <b>{counts.packages}</b>
            <span>个套餐</span>
          </div>
          <div>
            <b>{counts.comics}</b>
            <span>场漫展</span>
          </div>
          <div>
            <b>{counts.partners}</b>
            <span>个品牌</span>
          </div>
          <div>
            <b>{counts.texts}</b>
            <span>条文案</span>
          </div>
        </div>
      </section>

      <div className="page">
        <div className="stack">
          {/* 草稿闸门：改的东西全进草稿，客户还看不到，这里必须明说，否则人会以为已经上线 */}
          <div className={`draft-bar ${draftState?.draft ? 'dirty' : 'clean'}`}>
            {draftState?.draft ? (
              <>
                <span className="draft-dot" />
                <b>有未发布的改动</b>
                <span className="muted">
                  右侧预览已经是最新的，但客户看到的还是 v{draftState.lastVersion ?? 0}。
                  满意了点右边按钮，剩下的改完再发。
                </span>
                <span className="draft-spacer" />
                <label className="draft-toggle" title="开着时保存即发布，适合一个人改内容">
                  <input
                    type="checkbox"
                    checked={autoPub}
                    onChange={(e) => {
                      setAutoPub(e.target.checked)
                      localStorage.setItem('fastapp.autopublish', e.target.checked ? '1' : '0')
                    }}
                  />
                  改完自动上线
                </label>
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const r = await api.publishContent('门店与文案/套餐/公告发布')
                      setNotice(`已发布 v${r.version}，客户现在看到的就是这一版`)
                    }, '')
                  }
                >
                  发布到小程序
                </Button>
              </>
            ) : (
              <>
                <span className="draft-dot ok" />
                <b>线上就是最新</b>
                <span className="muted">没有草稿；改任何东西都会先存成草稿，客户看不到，直到你点「发布」。</span>
              </>
            )}
          </div>

          <div className="filters">
            {(
              [
                ['studio', '门店与文案', 'store'],
                ['comics', '漫展计划', 'flag'],
                ['notices', '公告', 'email'],
                ['partners', '合作品牌', 'briefcase'],
              ] as [Tab, string, IconName][]
            ).map(([key, label, icon]) => (
              <button key={key} className={`chip chip-icon ${tab === key ? 'active' : ''}`} onClick={() => setTab(key)}>
                <Icon name={icon} size={15} />
                {label}
              </button>
            ))}
          </div>

          {!shown ? (
            <Card>
              <p className="muted">加载中…</p>
            </Card>
          ) : tab === 'packages' ? (
            <Packages rows={shown.packages} busy={busy} run={run} />
          ) : tab === 'comics' ? (
            <Comics rows={shown.comicCons} busy={busy} run={run} />
          ) : tab === 'notices' ? (
            <Notices rows={shown.notices} busy={busy} run={run} />
          ) : tab === 'partners' ? (
            <Partners rows={shown.partners} busy={busy} run={run} />
          
          ) : (
            <Studio embedded />
          )}
        </div>

        <aside className="rail rail-wide preview-rail">
          <div className="rail-card">
            <div className="rail-title">
              小程序预览 <i>{draftState?.draft ? '草稿' : '线上'}</i>
              <button className="link-btn" onClick={() => setPreviewKey((k) => k + 1)}>刷新</button>
            </div>
            {previewReady ? (
              <div className="phone">
                <iframe
                  className="phone-frame"
                  key={previewKey}
                  src={previewUrl || 'about:blank'}
                  title="小程序预览"
                />
              </div>
            ) : (
              <div className="preview-missing">
                <b>{previewReady === null ? '正在检查预览资源…' : '服务端还没有 H5 预览包'}</b>
                <span>
                  把部署包里的 <code>public/</code> 拷到 NAS 的 <code>fastapp/public</code>，再
                  <code> docker compose restart api</code>。
                </span>
              </div>
            )}
            <p className="field-hint" style={{ margin: '8px 0 0' }}>
              这是真的小程序页面（H5 构建），带草稿数据渲染。左侧一改，这里会自动刷新（半秒后）；上面的「刷新」只是手动兜底。
            </p>
          </div>

          <div className="rail-card">
            <div className="rail-title">
              发布与版本 <i>当前 v{draftState?.lastVersion ?? 0}</i>
            </div>
            {draftState?.draft ? (
              <p className="field-hint" style={{ marginTop: 0 }}>
                有一份未发布的草稿（{draftState.draftUpdatedAt ? draftState.draftUpdatedAt.slice(5, 16).replace('T', ' ') : ''} 保存）。
                回滚会先灌进草稿，确认没问题再点发布。
              </p>
            ) : (
              <p className="field-hint" style={{ marginTop: 0 }}>
                现在没有草稿。下面这些按钮是用来"留还原点"的：发版前存一版，改坏了能退回来。
              </p>
            )}
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <Button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const r = await api.snapshotContent('手动存档')
                    setNotice(`已存档 v${r.version}`)
                  }, '')
                }
              >
                存档当前
              </Button>
              <Button
                variant="primary"
                disabled={busy || !draftState?.draft}
                onClick={() =>
                  void run(async () => {
                    const r = await api.publishContent('从草稿发布')
                    setNotice(`已发布 v${r.version}`)
                  }, '')
                }
              >
                发布草稿
              </Button>
              <Button
                disabled={busy || !draftState?.draft}
                onClick={() =>
                  void run(async () => {
                    await api.discardContentDraft()
                    setNotice('草稿已放弃')
                  }, '')
                }
              >
                放弃草稿
              </Button>
            </div>
            <div style={{ marginTop: 10 }}>
              {versions.slice(0, 6).map((v) => (
                <div className="rail-row" key={v.version}>
                  <span className="t">v{v.version}</span>
                  <span className="n">{v.note ?? '—'}</span>
                  <button
                    type="button"
                    className="link-btn"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await api.restoreContentVersion(v.version)
                        setNotice(`v${v.version} 已灌入草稿，检查后点「发布草稿」生效`)
                      }, '')
                    }
                  >
                    回滚
                  </button>
                </div>
              ))}
              {versions.length === 0 ? <p className="field-hint">还没有任何版本，点「存档当前」建第一版。</p> : null}
            </div>
            <p className="field-hint" style={{ margin: '8px 0 0' }}>
              只留最近 3 个版本，旧的自动清掉。
            </p>
          </div>
        </aside>
      </div>
    </>
  )
}

/* ------------------------------------------------------------------ 套餐 */

export function Packages({
  rows,
  busy,
  run,
}: {
  rows: AdminPackage[]
  busy: boolean
  run: (fn: () => Promise<unknown>, done: string) => Promise<void>
}) {
  const [editing, setEditing] = useState<AdminPackage | null>(null)
  const [draft, setDraft] = useState({
    price: '',
    priceXiaqi: '',
    description: '',
    durationMin: '',
    bufferMin: '',
    retouchCount: '',
  })

  function start(p: AdminPackage) {
    setEditing(p)
    setDraft({
      price: String(p.price / 100),
      priceXiaqi: p.price_xiaqi === null ? '' : String(p.price_xiaqi / 100),
      description: p.description,
      durationMin: String(p.duration_min ?? 120),
      bufferMin: String(p.buffer_min ?? 30),
      retouchCount: p.retouch_count === null ? '' : String(p.retouch_count),
    })
  }

  return (
    <>
      <Card>
        <table className="table price-table">
          <thead>
            <tr>
              <th>套餐</th>
              <th>类型</th>
              <th>价格</th>
              <th>时长 / 缓冲</th>
              <th>精修张数</th>
              <th>状态</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td>
                  <strong>{p.name}</strong>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {p.description || '（没有介绍文字）'}
                  </div>
                </td>
                <td>
                  {p.service_type === 'zhengpian' ? '正片' : '场照'}
                  {p.per_person === 1 ? ` · 按人计（${p.min_guests} 人起）` : ''}
                </td>
                <td className="num">
                  {yuan(p.price)}
                  {p.price_xiaqi !== null ? ` / 夏七 ${yuan(p.price_xiaqi)}` : ''}
                </td>
                <td>
                  {p.duration_min} 分 + {p.buffer_min} 分
                </td>
                <td>{p.retouch_count === null ? '按工作室设置' : `${p.retouch_count} 张`}</td>
                <td>{p.active === 1 ? <Badge tone="ok">在架</Badge> : <Badge tone="muted">已下架</Badge>}</td>
                <td>
                  <div className="row-actions">
                    <Button variant="ghost" onClick={() => start(p)}>
                      修改
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void run(() => api.patchPackage(p.id, { active: p.active !== 1 }), '已切换上架状态')}
                    >
                      {p.active === 1 ? '下架' : '上架'}
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {editing ? (
        <Card>
          <h2 className="card-title">修改「{editing.name}」</h2>
          <div className="split">
            <Field label="价格（元）" value={draft.price} onChange={(v) => setDraft({ ...draft, price: v })} />
            <Field
              label="夏七的价格（元）"
              value={draft.priceXiaqi}
              onChange={(v) => setDraft({ ...draft, priceXiaqi: v })}
              hint="留空 = 与主价相同"
            />
            <Field
              label="时长（分钟）"
              value={draft.durationMin}
              onChange={(v) => setDraft({ ...draft, durationMin: v })}
              hint="决定客户能看到几个时段：2 小时一天 3 场，30 分钟一天 12 场"
            />
            <Field label="单后缓冲（分钟）" value={draft.bufferMin} onChange={(v) => setDraft({ ...draft, bufferMin: v })} hint="换场、补妆、走动的时间" />
            <Field
              label="精修张数"
              value={draft.retouchCount}
              onChange={(v) => setDraft({ ...draft, retouchCount: v })}
              hint="留空 = 跟随工作台设置（正片默认 9 张）"
            />
            <Field label="介绍文字" value={draft.description} onChange={(v) => setDraft({ ...draft, description: v })} hint="小程序套餐卡上的一行字，建议 12 字以内" />
          </div>
          <div className="row-actions" style={{ marginTop: 12 }}>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() =>
                void run(
                  () =>
                    api.patchPackage(editing.id, {
                      price: Math.round(Number(draft.price) * 100),
                      priceXiaqi: draft.priceXiaqi.trim() === '' ? null : Math.round(Number(draft.priceXiaqi) * 100),
                      description: draft.description,
                      durationMin: Number(draft.durationMin),
                      bufferMin: Number(draft.bufferMin),
                      retouchCount: draft.retouchCount.trim() === '' ? null : Number(draft.retouchCount),
                    }),
                  '已保存，小程序端下次进入就会看到新价格',
                ).then(() => setEditing(null))
              }
            >
              保存
            </Button>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              取消
            </Button>
          </div>
        </Card>
      ) : null}
    </>
  )
}

/* ------------------------------------------------------------------ 漫展 */

function Comics({
  rows,
  busy,
  run,
}: {
  rows: AdminComicCon[]
  busy: boolean
  run: (fn: () => Promise<unknown>, done: string) => Promise<void>
}) {
  const [form, setForm] = useState({ name: '', startDate: '', endDate: '', location: '', coverUrl: '' })
  // 一个隐藏 input 服务所有卡片：点哪张卡就把 conId 记下来，再触发选图
  const fileRef = useRef<HTMLInputElement>(null)
  const uploadTarget = useRef('')

  function pickFiles(conId: string) {
    uploadTarget.current = conId
    fileRef.current?.click()
  }

  function onFilesPicked(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    e.target.value = '' // 清空后才能连续两次选同一张图
    const conId = uploadTarget.current
    if (!conId || files.length === 0) return
    // 逐张上传 + 逐张入库：任何一张失败都会停在中途，已成功的不会白传
    void run(async () => {
      for (const file of files) {
        const url = await api.uploadFile(file, 'photos')
        await api.addComicMedia(conId, { url, kind: 'poster' })
      }
    }, `已上传 ${files.length} 张宣传图${files.length === 1 ? '，第一张会自动成为封面' : ''}`)
  }

  return (
    <>
      <input ref={fileRef} type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={onFilesPicked} />

      <Card>
        <h2 className="card-title">新增漫展</h2>
        <div className="split">
          <Field label="名称" value={form.name} onChange={(v) => setForm({ ...form, name: v })} placeholder="如 CP30 上海同人祭" />
          <Field label="开始日" value={form.startDate} onChange={(v) => setForm({ ...form, startDate: v })} placeholder="2026-12-20" />
          <Field label="结束日" value={form.endDate} onChange={(v) => setForm({ ...form, endDate: v })} placeholder="2026-12-22" />
          <Field label="地点" value={form.location} onChange={(v) => setForm({ ...form, location: v })} />
          <Field
            label="封面图 URL（可选）"
            value={form.coverUrl}
            onChange={(v) => setForm({ ...form, coverUrl: v })}
            hint="兼容老数据用；新建的漫展要点「发布草稿」后才会出现在下面，届时再「上传宣传图」，第一张会自动写回封面"
          />
        </div>
        <div className="row-actions" style={{ marginTop: 12 }}>
          <Button
            variant="primary"
            disabled={busy || !form.name.trim() || !form.startDate || !form.endDate}
            onClick={() =>
              void run(
                () =>
                  api.createComicCon({
                    name: form.name.trim(),
                    startDate: form.startDate,
                    endDate: form.endDate,
                    location: form.location,
                    coverUrl: form.coverUrl,
                  }),
                '已新增，首页横滑里会多一张卡',
              ).then(() => setForm({ name: '', startDate: '', endDate: '', location: '', coverUrl: '' }))
            }
          >
            新增
          </Button>
        </div>
      </Card>

      {rows.length === 0 ? (
        <Card>
          <Empty title="还没有漫展计划" hint="先建一条漫展，再给它上传宣传图" />
        </Card>
      ) : (
        <div className="comic-list">
          {rows.map((c) => {
            const media = c.media ?? []
            const cover = c.cover_url || media[0]?.url || ''
            return (
              <Card key={c.id}>
                <div className="comic-head">
                  {cover ? (
                    <img className="comic-cover" src={cover} alt={c.name} />
                  ) : (
                    <div className="comic-cover comic-cover-fallback">暂无封面</div>
                  )}
                  <div className="comic-info">
                    <b className="comic-name">{c.name}</b>
                    <span className="comic-meta">
                      {c.start_date} → {c.end_date} · {c.location || '未填地点'}
                    </span>
                    <span className="comic-meta">
                      {media.length > 0 ? `${media.length} 张宣传图` : '还没有宣传图'}
                      {c.cover_url ? ' · 兼容封面已设置' : ''}
                    </span>
                  </div>
                  <div className="comic-actions">
                    <Button disabled={busy} onClick={() => pickFiles(c.id)}>
                      上传宣传图
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        if (!window.confirm(`删除「${c.name}」？它的宣传图会一起删掉；已经下过单的日期不受影响。`)) return
                        void run(() => api.deleteComicCon(c.id), '已删除')
                      }}
                    >
                      删除漫展
                    </Button>
                  </div>
                </div>

                {media.length > 0 ? (
                  <div className="comic-media-grid">
                    {media.map((m) => (
                      <figure key={m.id} className="comic-media-item">
                        <img src={m.url} alt={`${c.name} 宣传图`} />
                        <span className="comic-kind">{m.kind === 'banner' ? '横幅' : '海报'}</span>
                        <Button
                          variant="danger"
                          disabled={busy}
                          onClick={() => void run(() => api.deleteComicMedia(c.id, m.id), '已删除宣传图')}
                        >
                          删除
                        </Button>
                      </figure>
                    ))}
                  </div>
                ) : null}
              </Card>
            )
          })}
        </div>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ 公告 */

function Notices({
  rows,
  busy,
  run,
}: {
  rows: AdminNotice[]
  busy: boolean
  run: (fn: () => Promise<unknown>, done: string) => Promise<void>
}) {
  const [form, setForm] = useState({ title: '', content: '', pinned: false })

  return (
    <>
      <Card>
        <h2 className="card-title">发公告</h2>
        <div className="split">
          <Field label="标题" value={form.title} onChange={(v) => setForm({ ...form, title: v })} />
        </div>
        <label className="field">
          <span className="field-label">正文</span>
          <textarea
            className="input"
            rows={5}
            value={form.content}
            onChange={(e) => setForm({ ...form, content: e.target.value })}
            placeholder="换行会原样显示"
          />
        </label>
        <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
          <input type="checkbox" checked={form.pinned} onChange={(e) => setForm({ ...form, pinned: e.target.checked })} />
          <span>置顶</span>
        </label>
        <div className="row-actions" style={{ marginTop: 12 }}>
          <Button
            variant="primary"
            disabled={busy || !form.title.trim() || !form.content.trim()}
            onClick={() =>
              void run(() => api.createNotice({ ...form, title: form.title.trim(), content: form.content.trim() }), '已发布').then(() =>
                setForm({ title: '', content: '', pinned: false }),
              )
            }
          >
            发布
          </Button>
        </div>
      </Card>

      <Card>
        {rows.length === 0 ? (
          <Empty title="还没有公告" />
        ) : (
          <div className="list-row">
            {rows.map((n) => (
              <div key={n.id} className="list-item">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <strong>
                    {n.pinned === 1 ? <Badge tone="warn">置顶</Badge> : null} {n.title}
                  </strong>
                  <span className="muted">{n.published_at}</span>
                </div>
                <p className="muted" style={{ whiteSpace: 'pre-wrap', margin: '6px 0' }}>
                  {n.content}
                </p>
                <div className="row-actions">
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void run(() => api.patchNotice(n.id, { pinned: n.pinned !== 1 }), '已切换置顶')}
                  >
                    {n.pinned === 1 ? '取消置顶' : '置顶'}
                  </Button>
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm(`删除公告「${n.title}」？`)) return
                      void run(() => api.deleteNotice(n.id), '已删除')
                    }}
                  >
                    删除
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  )
}

/* ------------------------------------------------------------------ 品牌 */

function Partners({
  rows,
  busy,
  run,
}: {
  rows: AdminPartner[]
  busy: boolean
  run: (fn: () => Promise<unknown>, done: string) => Promise<void>
}) {
  const [draft, setDraft] = useState<{ id: string; name: string; category: string; sort: string } | null>(null)
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState({ name: '', category: '', sort: '0' })

  return (
    <Card>
      <div className="card-head">
        <div>
          <h2 className="card-title" style={{ marginBottom: 2 }}>
            本站品牌
          </h2>
          <p className="muted" style={{ margin: 0 }}>
            首页「本站品牌」的三个格子和客片页的分类都来自这张表 —— 名字改这里，两边一起变。
          </p>
        </div>
        <Button variant="primary" onClick={() => setCreating((v) => !v)}>
          {creating ? '收起' : '新增品牌'}
        </Button>
      </div>

      {creating ? (
        <div className="inline-form">
          <label>
            <span>品牌名</span>
            <input value={form.name} maxLength={64} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="如 青衫汉服馆" />
          </label>
          <label>
            <span>类别</span>
            <input value={form.category} maxLength={32} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="服装支持 / 妆造支持 / 漫展合作" />
          </label>
          <label style={{ maxWidth: 90 }}>
            <span>排序</span>
            <input value={form.sort} onChange={(e) => setForm({ ...form, sort: e.target.value })} />
          </label>
          <Button
            variant="primary"
            disabled={busy || form.name.trim().length === 0}
            onClick={() =>
              void run(async () => {
                await api.createPartner({ name: form.name.trim(), category: form.category.trim(), sort: Number(form.sort) || 0 })
                setForm({ name: '', category: '', sort: '0' })
                setCreating(false)
              }, '品牌已新增')
            }
          >
            保存
          </Button>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <Empty title="还没有品牌" hint="首页「本站品牌」现在应该是空的，新增一个就会出现在小程序上。" />
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>品牌</th>
              <th>类别</th>
              <th style={{ width: 70 }}>排序</th>
              <th style={{ width: 130 }} />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const editing = draft?.id === p.id
              return (
                <tr key={p.id}>
                  <td>
                    {editing ? (
                      <input value={draft.name} maxLength={64} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                    ) : (
                      <>
                        <strong>{p.name}</strong>
                        <div className="muted" style={{ fontSize: 11.5 }}>
                          {p.id}
                        </div>
                      </>
                    )}
                  </td>
                  <td>
                    {editing ? (
                      <input
                        value={draft.category}
                        maxLength={32}
                        onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                      />
                    ) : (
                      p.category || '—'
                    )}
                  </td>
                  <td>
                    {editing ? (
                      <input value={draft.sort} style={{ width: 60 }} onChange={(e) => setDraft({ ...draft, sort: e.target.value })} />
                    ) : (
                      p.sort ?? 0
                    )}
                  </td>
                  <td>
                    <div className="toolbar">
                      {editing ? (
                        <>
                          <Button
                            variant="primary"
                            disabled={busy}
                            onClick={() =>
                              void run(async () => {
                                await api.patchPartner(p.id, {
                                  name: draft.name.trim(),
                                  category: draft.category.trim(),
                                  sort: Number(draft.sort) || 0,
                                })
                                setDraft(null)
                              }, '品牌已保存')
                            }
                          >
                            保存
                          </Button>
                          <Button variant="ghost" onClick={() => setDraft(null)}>
                            取消
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            variant="ghost"
                            onClick={() => setDraft({ id: p.id, name: p.name, category: p.category ?? '', sort: String(p.sort ?? 0) })}
                          >
                            编辑
                          </Button>
                          <Button
                            variant="ghost"
                            disabled={busy}
                            onClick={() => {
                              if (!window.confirm(`删除品牌「${p.name}」？下面还有客片时会拒绝。`)) return
                              void run(() => api.deletePartner(p.id), '已删除')
                            }}
                          >
                            删除
                          </Button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </Card>
  )
}

function messageOf(e: unknown): string {
  if (e instanceof ApiError) return `${e.message}${e.code ? `（${e.code}）` : ''}`
  return e instanceof Error ? e.message : String(e)
}
