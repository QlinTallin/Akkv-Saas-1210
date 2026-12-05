import { useCallback, useEffect, useState } from 'react'
import { api, type AdminStudio } from '../api'
import { Button, Card, Empty } from '../ui'
import { metaOf, TEXT_GROUPS } from '../textMeta'
import BusinessRules from './BusinessRules'

/**
 * 工作室信息 + 站点文案。
 *
 * 小程序首页头图那块字（名称、标语、简介、电话、微信）、页脚的年份/家庭数/评分，
 * 以及预约须知这类长文本，全在这里改。它们本来散在 texts 和 settings 两张表里，
 * 后端合成一个 /admin/content 返回，运营不需要知道表结构。
 */
export default function Studio({ embedded = false }: { embedded?: boolean }) {
  const [studio, setStudio] = useState<AdminStudio | null>(null)
  const [texts, setTexts] = useState<Record<string, string>>({})
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [groupTab, setGroupTab] = useState<string>('全部')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await api.adminContent()
      // 草稿优先：不然改了文案看不出变化，人会以为没保存
      const draftState = await api.adminContentDraft().catch(() => null)
      const d = draftState?.draft as
        | { texts?: Record<string, string>; studio?: Record<string, unknown> }
        | null
        | undefined
      setStudio({ ...data.studio, ...(d?.studio ?? {}) } as typeof data.studio)
      setTexts({ ...data.texts, ...(d?.texts ?? {}) })
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const saveStudio = async () => {
    if (!studio) return
    setBusy('studio')
    setError('')
    setSaved('')
    try {
      await api.saveStudio({ ...studio, foundedYear: Number(studio.foundedYear), families: Number(studio.families), rating: Number(studio.rating) })
      setSaved('工作室信息已保存')
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setBusy('')
    }
  }

  const dirtyKeys = Object.keys(draft).filter((k) => draft[k] !== (texts[k] ?? ''))

  const saveAll = async () => {
    if (dirtyKeys.length === 0) return
    setBusy('__all')
    setError('')
    try {
      for (const key of dirtyKeys) {
        await api.saveText(key, draft[key] ?? texts[key] ?? '')
        setTexts((p) => ({ ...p, [key]: draft[key] ?? '' }))
      }
      setDraft({})
      setSaved(`已保存 ${dirtyKeys.length} 处文案`)
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setBusy('')
    }
  }

  const saveText = async (key: string) => {
    setBusy(key)
    setError('')
    setSaved('')
    try {
      await api.saveText(key, draft[key] ?? texts[key] ?? '')
      setTexts((prev) => ({ ...prev, [key]: draft[key] ?? prev[key] ?? '' }))
      setDraft((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
      setSaved(`已保存：${key}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setBusy('')
    }
  }

  const setField = (patch: Partial<AdminStudio>) => {
    if (!studio) return
    setStudio({ ...studio, ...patch })
  }

  return (
    <div className="stack">
      {embedded ? null : (
      <header className="page-head">
        <div>
          <h1 className="page-title">工作室信息</h1>
          <p className="page-desc">改完直接生效，不用重新发版。前台看到的就是这些字。</p>
        </div>
        <Button onClick={() => void load()} loading={loading}>
          刷新
        </Button>
      </header>
      )}

      {error ? (
        <Card>
          <span className="error-text">{error}</span>
        </Card>
      ) : null}
      {saved ? (
        <Card>
          <span className="ok-text">{saved}</span>
        </Card>
      ) : null}

      <Card>
        <div className="card-title">首页头图与页脚</div>
        {loading || !studio ? (
          <div className="empty-hint">正在加载…</div>
        ) : (
          <>
            <div className="form-grid">
              <label>
                <span>工作室名</span>
                <input value={studio.name} maxLength={64} onChange={(e) => setField({ name: e.target.value })} />
              </label>
              <label>
                <span>英文名</span>
                <input value={studio.enName} maxLength={32} onChange={(e) => setField({ enName: e.target.value })} />
              </label>
              <label>
                <span>一句话标语</span>
                <input value={studio.tagline} maxLength={120} onChange={(e) => setField({ tagline: e.target.value })} />
              </label>
              <label>
                <span>拍摄方式标签</span>
                <input
                  value={studio.mode}
                  maxLength={64}
                  placeholder="外拍 · 漫展现场"
                  onChange={(e) => setField({ mode: e.target.value })}
                />
              </label>
              <label>
                <span>电话</span>
                <input value={studio.phone} maxLength={32} onChange={(e) => setField({ phone: e.target.value })} />
              </label>
              <label>
                <span>微信</span>
                <input value={studio.wechat} maxLength={64} onChange={(e) => setField({ wechat: e.target.value })} />
              </label>
              <label>
                <span>邮箱</span>
                <input value={studio.email} maxLength={120} onChange={(e) => setField({ email: e.target.value })} />
              </label>
              <label>
                <span>成立年份</span>
                <input
                  type="number"
                  value={studio.foundedYear}
                  onChange={(e) => setField({ foundedYear: Number(e.target.value) })}
                />
              </label>
              <label>
                <span>服务家庭数</span>
                <input
                  type="number"
                  value={studio.families}
                  onChange={(e) => setField({ families: Number(e.target.value) })}
                />
              </label>
              <label>
                <span>好评率（%）</span>
                <input type="number" value={studio.rating} onChange={(e) => setField({ rating: Number(e.target.value) })} />
              </label>
            </div>
            <label className="field-block">
              <span>工作室简介</span>
              <textarea
                rows={4}
                value={studio.intro}
                maxLength={2000}
                onChange={(e) => setField({ intro: e.target.value })}
              />
            </label>
            <div className="row" style={{ marginTop: 12 }}>
              <Button variant="primary" loading={busy === 'studio'} onClick={() => void saveStudio()}>
                保存工作室信息
              </Button>
            </div>
          </>
        )}
      </Card>

      {/* 0.6.9：营业/定金/预约须知从「设置」页搬到这里（设置页不再重复编辑小程序内容） */}
      <BusinessRules />

      <Card>
        <div className="card-head">
          <div>
            <div className="card-title" style={{ marginBottom: 2 }}>
              站点文案
            </div>
            <p className="field-hint" style={{ margin: 0 }}>
              短句在这里改；<b>「预约须知」两段</b>（摘要 4 条 + 全文）在上面「营业与规则」卡里，这里不重复出现。长文本保留【】开头的章节行会渲染成小标题。
            </p>
          </div>
          <div className="toolbar">
            <span className="muted" style={{ fontSize: 12 }}>
              {dirtyKeys.length > 0 ? `已改 ${dirtyKeys.length} 处未保存` : '全部已同步'}
            </span>
            <Button variant="primary" disabled={dirtyKeys.length === 0 || busy !== ''} loading={busy === '__all'} onClick={() => void saveAll()}>
              保存全部
            </Button>
          </div>
        </div>

        <div className="filters" style={{ marginBottom: 4 }}>
          {['全部', ...TEXT_GROUPS].map((g) => (
            <button key={g} className={`chip ${groupTab === g ? 'active' : ''}`} onClick={() => setGroupTab(g)}>
              {g}
            </button>
          ))}
        </div>
        {loading ? (
          <div className="empty-hint">正在加载…</div>
        ) : Object.keys(texts).length === 0 ? (
          <Empty title="还没有文案" hint="后端 texts 表为空，先跑一次 seed。" />
        ) : (
          <div>
            {TEXT_GROUPS.filter((g) => groupTab === '全部' || g === groupTab).map((group) => {
              const keys = Object.keys(texts)
                .filter((k) => metaOf(k).group === group && !metaOf(k).hidden)
                .sort()
              if (keys.length === 0) return null
              return (
                <div key={group} className="text-group">
                  <div className="text-group-title">
                    {group}
                    <small>{keys.length} 处</small>
                  </div>
                  <div className="text-list">
                    {keys.map((key) => {
                      const meta = metaOf(key)
                      const value = draft[key] ?? texts[key] ?? ''
                      const dirty = draft[key] !== undefined && draft[key] !== texts[key]
                      const long = meta.multiline || value.length > 60 || value.includes('\n')
                      return (
                        <div key={key} className="text-row">
                          <div className="text-key">
                            {meta.label}
                            <em>{meta.where}</em>
                            <code>{key}</code>
                          </div>
                          <div>
                            {long ? (
                              <textarea
                                className="input"
                                rows={Math.min(12, Math.max(3, value.split('\n').length + 1))}
                                value={value}
                                onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                              />
                            ) : (
                              <input
                                className="input"
                                value={value}
                                onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                              />
                            )}
                          </div>
                          <div className="row-actions">
                            <Button
                              variant={dirty ? 'primary' : 'ghost'}
                              loading={busy === key}
                              onClick={() => void saveText(key)}
                            >
                              {dirty ? '保存' : '已同步'}
                            </Button>
                            {dirty ? (
                              <Button
                                onClick={() =>
                                  setDraft((p) => {
                                    const n = { ...p }
                                    delete n[key]
                                    return n
                                  })
                                }
                              >
                                撤销
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Card>

      {/* 预览：改完这些字，客户在小程序首页头图上看到的就是这样 */}
      {texts['studio.name'] ? (
        <Card>
          <div className="card-title">首页头图会显示成</div>
          <div className="mini-hero">
            <div className="mini-hero-inner">
              <strong>{texts['studio.name']}</strong>
              <span>{texts['studio.tagline']}</span>
              <em>{texts['studio.mode']}</em>
            </div>
          </div>
          <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
            这里只是文字预览，背景图在「客片管理」里勾选「首页头图」决定。
          </p>
        </Card>
      ) : null}
    </div>
  )
}
