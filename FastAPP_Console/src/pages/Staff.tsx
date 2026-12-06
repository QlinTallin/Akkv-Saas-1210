import { useCallback, useEffect, useState } from 'react'
import { api, type StaffMember } from '../api'
import { Badge, Button, Card, Field, Empty } from '../ui'

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : '出错了'
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/**
 * 一行账号的「收件邮箱」输入。
 * 用 key="{id}:{email}" 在保存后重新挂载，避免父级 load() 完还留着旧草稿。
 */
function EmailEditor({
  staff,
  busy,
  onSave,
}: {
  staff: StaffMember
  busy: boolean
  onSave: (email: string) => void
}) {
  const [value, setValue] = useState(staff.email ?? '')
  const saved = staff.email ?? ''
  const trimmed = value.trim()
  const invalid = trimmed !== '' && !EMAIL_RE.test(trimmed)
  return (
    <label className="field" style={{ marginTop: 10, maxWidth: 380 }}>
      <span className="field-label">收件邮箱（新订单通知发到这里；留空 = 不发邮件）</span>
      <div className="row-8" style={{ marginTop: 6 }}>
        <input
          className="input"
          type="email"
          value={value}
          disabled={busy}
          placeholder="name@example.com"
          onChange={(e) => setValue(e.target.value)}
        />
        <Button
          disabled={busy || invalid || trimmed === saved}
          onClick={() => onSave(trimmed)}
        >
          保存邮箱
        </Button>
      </div>
      {invalid ? <span className="field-hint">邮箱格式不对，检查一下 @ 和点号。</span> : null}
    </label>
  )
}

/**
 * 员工与权限。
 *
 * 两条规则写死在界面上，免得以后自己踩：
 *   1) 店长账号不能被改成"最后一个是摄影师"，服务端也会拦（LAST_ADMIN）。
 *   2) 功能权限只决定"能不能点"，摄影师看到的行还受数据范围限制（只看自己的单）。
 */
export default function Staff() {
  const [rows, setRows] = useState<StaffMember[]>([])
  const [perms, setPerms] = useState<Array<{ value: string; label: string }>>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)

  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [role, setRole] = useState<'photographer' | 'admin'>('photographer')
  const [bindPhotographer, setBindPhotographer] = useState('')
  const [photographers, setPhotographers] = useState<Array<{ value: string; name: string }>>([])

  const load = useCallback(async () => {
    setError('')
    try {
      const d = await api.staff()
      setRows(d.staff)
      setPerms(d.permissions)
      setPhotographers(d.photographers ?? [])
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function run(fn: () => Promise<unknown>, msg: string) {
    setBusy(true)
    setError('')
    try {
      await fn()
      setNotice(msg)
      await load()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  const photographer = perms.filter((p) => p.value !== 'staff:write')

  return (
    <>
      <div className="page-head">
        <div>
          <h1>员工与权限</h1>
          <p className="sub">一个店可以有多个账号。摄影师的账号只能看到自己的订单与排期。</p>
        </div>
      </div>

      {error ? <div className="banner error">{error}</div> : null}
      {notice ? <div className="banner ok">{notice}</div> : null}

      <div className="page">
        <div className="stack">
          <Card>
            <div className="card-title">添加账号</div>
            <div className="grid grid-3">
              <Field label="称呼" value={name} onChange={setName} placeholder="如：小夏" />
              <Field label="手机号（登录用）" value={phone} onChange={setPhone} placeholder="11 位手机号" />
              <label className="field">
                <span className="field-label">角色</span>
                <select className="input" value={role} onChange={(e) => setRole(e.target.value as 'admin' | 'photographer')}>
                  <option value="photographer">摄影师</option>
                  <option value="admin">店长（全部权限）</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">作为哪位摄影师接单（也决定工作台"我的拍摄"）</span>
                <select className="input" value={bindPhotographer} onChange={(e) => setBindPhotographer(e.target.value)} >
                  <option value="">未绑定</option>
                  {photographers.map((p) => (
                    <option key={p.value} value={p.value}>{p.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <Button
                variant="primary"
                disabled={busy || !name.trim() || !/^1\d{10}$/.test(phone)}
                onClick={() =>
                  void run(async () => {
                    await api.createStaff({ name: name.trim(), phone, role, photographer: bindPhotographer || null })
                    setName('')
                    setPhone('')
                  }, '账号已建好，让他用这个手机号 + 验证码登录')
                }
              >
                创建
              </Button>
              <span className="field-hint">客户账号不能改成员工账号，换个手机号。</span>
            </div>
          </Card>

          <Card>
            <div className="card-title">
              账号列表 <Badge>{rows.length} 人</Badge>
            </div>
            {loading ? (
              <p className="muted">加载中…</p>
            ) : rows.length === 0 ? (
              <Empty title="还没有附属账号" />
            ) : (
              <div className="staff-list">
                {rows.map((s) => (
                  <div className={`staff-row ${s.disabled ? 'off' : ''}`} key={s.id}>
                    <button className="staff-main" onClick={() => setOpenId(openId === s.id ? null : s.id)}>
                      <span className="staff-avatar">{s.name.slice(0, 1)}</span>
                      <span className="staff-id">
                        <b>
                          {s.name}
                          {s.role === 'admin' ? <em className="tag tag-admin">店长</em> : <em className="tag">摄影师</em>}
                          {s.disabled ? <em className="tag tag-off">已停用</em> : null}
                        </b>
                        <small>
                          {s.phone}
                          {s.photographer ? ` · 绑定 ${s.photographer}` : ''}
                          {s.email ? ` · 邮箱 ${s.email}` : ' · 未设收件邮箱'}
                          {s.lastLoginAt ? ` · 上次登录 ${s.lastLoginAt.slice(5, 16).replace('T', ' ')}` : ' · 从未登录'}
                        </small>
                      </span>
                      <span className="staff-count">{s.permissions.length} 项权限</span>
                    </button>

                    {openId === s.id ? (
                      <div className="staff-perms">
                        {s.role === 'admin' ? (
                          <p className="field-hint" style={{ margin: 0 }}>店长默认拥有全部权限，不用勾。</p>
                        ) : (
                          <div className="perm-grid">
                            {photographer.map((p) => (
                              <label className="perm-item" key={p.value}>
                                <input
                                  type="checkbox"
                                  checked={s.permissions.includes(p.value)}
                                  disabled={busy}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? [...s.permissions, p.value]
                                      : s.permissions.filter((x) => x !== p.value)
                                    void run(() => api.updateStaff(s.id, { permissions: next }), '权限已更新，立即生效')
                                  }}
                                />
                                {p.label}
                              </label>
                            ))}
                          </div>
                        )}
                        <label className="field" style={{ marginTop: 10, maxWidth: 260 }}>
                          <span className="field-label">作为哪位摄影师接单</span>
                          <select
                            className="input"
                            value={s.photographer ?? ''}
                            disabled={busy}
                            onChange={(e) => void run(() => api.updateStaff(s.id, { photographer: e.target.value || null }), '绑定已更新')}
                          >
                            <option value="">未绑定</option>
                            {photographers.map((p) => (
                              <option key={p.value} value={p.value}>{p.name}</option>
                            ))}
                          </select>
                        </label>

                        <EmailEditor
                          key={`${s.id}:${s.email ?? ''}`}
                          staff={s}
                          busy={busy}
                          onSave={(email) => void run(() => api.setStaffEmail(s.id, email), email ? '收件邮箱已保存' : '已清空收件邮箱')}
                        />

                        <div className="row" style={{ marginTop: 10 }}>
                          <Button
                            disabled={busy}
                            onClick={() => void run(() => api.updateStaff(s.id, { disabled: !s.disabled }), s.disabled ? '已启用' : '已停用')}
                          >
                            {s.disabled ? '启用这个账号' : '停用这个账号'}
                          </Button>
                          {s.disabled ? (
                            <Button
                              disabled={busy}
                              onClick={() => {
                                if (!confirm(`删除「${s.name}」这个账号？订单和排期不会删。`)) return
                                void run(() => api.deleteStaff(s.id), '账号已删除')
                              }}
                            >
                              删除账号
                            </Button>
                          ) : null}
                          {s.role === 'admin' ? (
                            <Button
                              disabled={busy}
                              onClick={() => void run(() => api.updateStaff(s.id, { role: 'photographer' }), '已降为摄影师')}
                            >
                              改为摄影师
                            </Button>
                          ) : (
                            <Button
                              disabled={busy}
                              onClick={() => void run(() => api.updateStaff(s.id, { role: 'admin' }), '已升为店长')}
                            >
                              升为店长
                            </Button>
                          )}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  )
}
