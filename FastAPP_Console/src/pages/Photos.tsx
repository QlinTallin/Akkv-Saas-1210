import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, type Photo } from '../api'
import { Button, Card, Empty } from '../ui'

interface Partner {
  id: string
  name: string
  category: string
}

/**
 * 客片管理：按品牌归档，上传即入库。
 *
 * 品牌不是自己填的字符串，而是 site.partners 里的 id ——
 * 因为小程序客片页就是按 brandId 过滤的，这里填错一个字那边就空一片。
 */
export default function Photos() {
  const [photos, setPhotos] = useState<Photo[]>([])
  const [partners, setPartners] = useState<Partner[]>([])
  const [brandId, setBrandId] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  /** 正在编辑的那张（小程序客片页的每个字段这里都要能改） */
  const [editing, setEditing] = useState<Photo | null>(null)
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null)
  // 图床挂了（内网没外网 / NAS 断网）时不要显示浏览器的碎图图标 + alt 文字
  const [broken, setBroken] = useState<Record<string, boolean>>({})
  const fileRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [list, site] = await Promise.all([api.adminPhotos(), api.site()])
      setPhotos(list)
      const brands = (site as unknown as { partners?: Partner[] }).partners ?? []
      setPartners(brands)
      setBrandId((prev) => prev || brands[0]?.id || '')
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const brandName = useMemo(() => {
    const map = new Map(partners.map((p) => [p.id, p.name]))
    return (id?: string) => (id ? (map.get(id) ?? '未归类') : '未归类')
  }, [partners])

  const upload = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    if (!brandId) {
      setError('先选一个品牌再上传')
      return
    }
    setBusy('upload')
    setError('')
    try {
      for (const file of Array.from(files)) {
        const url = await api.uploadFile(file, 'photos')
        await api.adminCreatePhoto({
          url,
          title: file.name.replace(/\.[^.]+$/, '').slice(0, 20),
          category: 'photo',
          brandId,
        })
      }
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : '上传失败')
    } finally {
      setBusy('')
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const remove = async (photo: Photo) => {
    if (!window.confirm(`删除「${photo.title || photo.id}」？会同时删掉存储里的图片。`)) return
    setBusy(photo.id)
    setError('')
    try {
      await api.adminDeletePhoto(photo.id)
      setPhotos((prev) => prev.filter((p) => p.id !== photo.id))
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败')
    } finally {
      setBusy('')
    }
  }

  const save = async () => {
    if (!editing) return
    setBusy('save')
    setError('')
    try {
      await api.patchPhoto(editing.id, {
        title: editing.title,
        brandId: editing.brandId ?? null,
        category: editing.category,
        featured: Boolean(editing.featured),
        hero: Boolean(editing.hero),
      })
      setEditing(null)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <h1 className="page-title">客片管理</h1>
          <p className="page-desc">上传后立即出现在小程序「客片」页对应的品牌下。</p>
        </div>
        <Button onClick={() => void load()} loading={loading}>
          刷新
        </Button>
      </header>

      <div className="page">
        <div className="stack">
      <Card>
        <div className="toolbar">
          <div className="row">
            <span className="muted">归档到品牌</span>
            {partners.map((p) => (
              <button
                key={p.id}
                className={`chip ${brandId === p.id ? 'active' : ''}`}
                onClick={() => setBrandId(p.id)}
              >
                {p.name}
              </button>
            ))}
          </div>
          <div className="row">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => void upload(e.target.files)}
            />
            <Button variant="primary" loading={busy === 'upload'} onClick={() => fileRef.current?.click()}>
              上传客片
            </Button>
          </div>
        </div>
        <p className="field-hint">
          建议长边 1600px 以内、WebP 或 JPG。原图进 NAS 做交付，客片页只需要展示尺寸。
        </p>
      </Card>

      {error ? (
        <Card>
          <span className="error-text">{error}</span>
        </Card>
      ) : null}

      <Card>
        {loading ? (
          <div className="empty-hint" style={{ padding: '20px 0' }}>
            正在加载客片…
          </div>
        ) : photos.length === 0 ? (
          <Empty title="还没有客片" hint="选一个品牌，点上传客片。" />
        ) : (
          <div className="photo-grid">
            {photos.map((p) => (
              <figure key={p.id} className="photo-item" id={`ph-${p.id}`}>
                {broken[p.id] ? (
                  <div className="thumb-fallback">{(p.title || '客片').slice(0, 1)}</div>
                ) : (
                  <img
                    src={p.url}
                    alt={p.title}
                    loading="lazy"
                    onError={() => setBroken((prev) => ({ ...prev, [p.id]: true }))}
                  />
                )}
                <figcaption>
                  <span className="photo-title">{p.title || '未命名'}</span>
                  <span className="muted">{brandName(p.brandId)}</span>
                  <div className="row">
                    <Button
                      variant="ghost"
                      onClick={() => {
                        const r = document.getElementById(`ph-${p.id}`)?.getBoundingClientRect()
                        setAnchor(
                          r
                            ? {
                                left: Math.min(Math.max(12, r.right + 12), window.innerWidth - 400),
                                top: Math.min(Math.max(12, r.top), Math.max(12, window.innerHeight - 420)),
                              }
                            : { left: 24, top: 80 },
                        )
                        setEditing({ ...p })
                      }}
                    >
                      编辑
                    </Button>
                    <Button variant="ghost" loading={busy === p.id} onClick={() => void remove(p)}>
                      删除
                    </Button>
                  </div>
                </figcaption>
              </figure>
            ))}
          </div>
        )}
      </Card>

      {editing && anchor ? (
        <PhotoEditor
          photo={editing}
          partners={partners}
          anchor={anchor}
          busy={busy === 'save'}
          onChange={setEditing}
          onSave={() => void save()}
          onClose={() => {
            setEditing(null)
            setAnchor(null)
          }}
        />
      ) : null}
        </div>

        <aside className="rail">
          <div className="rail-card">
            <div className="rail-title">
              各品牌客片 <i>共 {photos.length} 张</i>
            </div>
            {partners.map((p) => {
              const n = photos.filter((x) => x.brandId === p.id).length
              const pct = photos.length ? Math.round((n / photos.length) * 100) : 0
              return (
                <div className="bar-line" key={p.id}>
                  <span className="k">{p.name.slice(0, 4)}</span>
                  <span className="b">
                    <i style={{ width: `${pct}%` }} />
                  </span>
                  <span className="v">{n}</span>
                </div>
              )
            })}
            <div className="rail-row">
              <span className="n muted">未归类 {photos.filter((x) => !x.brandId).length} 张</span>
            </div>
          </div>

          <div className="rail-card">
            <div className="rail-title">上传须知</div>
            <div className="rail-row">
              <span className="n">长边 1600px 以内，WebP 或 JPG</span>
            </div>
            <div className="rail-row">
              <span className="n">原图走 NAS 交付，客片页只放展示尺寸</span>
            </div>
            <div className="rail-row">
              <span className="n">勾「首页头图」的那张是首页大图</span>
            </div>
            <div className="rail-row">
              <span className="n">勾「首页精选」会进首页轮播</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}

/**
 * 编辑浮层：从被点的那张照片旁边弹出来，而不是把整个页面滚到底。
 * 用 fixed + 坐标钳制，窄屏时不会跑出视口。
 */
function PhotoEditor({
  photo,
  partners,
  anchor,
  busy,
  onChange,
  onSave,
  onClose,
}: {
  photo: Photo
  partners: Partner[]
  anchor: { left: number; top: number }
  busy: boolean
  onChange: (next: Photo) => void
  onSave: () => void
  onClose: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <>
      <div className="pe-mask" onClick={onClose} />
      <div className="pe-panel" style={{ left: anchor.left, top: anchor.top }}>
        <div className="pe-head">
          <b>编辑客片</b>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>
        <div className="pe-thumb">
          <img src={photo.url} alt={photo.title} />
        </div>
        <label className="pe-field">
          <span>标题</span>
          <input
            value={photo.title}
            maxLength={64}
            onChange={(e) => onChange({ ...photo, title: e.target.value })}
          />
        </label>
        <label className="pe-field">
          <span>归属品牌</span>
          <select
            value={photo.brandId ?? ''}
            onChange={(e) => onChange({ ...photo, brandId: e.target.value || undefined })}
          >
            <option value="">未归类</option>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <div className="pe-checks">
          <label className="check">
            <input
              type="checkbox"
              checked={Boolean(photo.featured)}
              onChange={(e) => onChange({ ...photo, featured: e.target.checked })}
            />
            <span>首页精选</span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={Boolean(photo.hero)}
              onChange={(e) => onChange({ ...photo, hero: e.target.checked })}
            />
            <span>首页头图</span>
          </label>
        </div>
        <p className="pe-hint">品牌和精选立刻影响小程序客片页与首页轮播，不用重新发版。</p>
        <div className="pe-foot">
          <Button variant="primary" loading={busy} onClick={onSave}>
            保存
          </Button>
          <Button onClick={onClose}>取消</Button>
        </div>
      </div>
    </>
  )
}
