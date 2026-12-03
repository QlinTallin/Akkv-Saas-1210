import { Button, Card } from '../ui'
import { usePrefs, exportPrefs, importPrefs, clearLocalCache } from '../lib/prefs'
import { useAuth } from '../auth'
import { useNavigate } from 'react-router-dom'

const VIEWS = [
  { key: 'table', label: '表格', note: '一屏看到所有单，适合批量改状态' },
  { key: 'cards', label: '卡片', note: '一单一卡，适合扫一眼今天谁拍什么' },
  { key: 'timeline', label: '日程', note: '按日期与时间竖排，适合看一天怎么排' },
]

const METHODS = [
  { key: 'times', label: '按出场次数平分', note: '同一场里所有设备功劳一样' },
  { key: 'value', label: '按购入价加权', note: '贵的机器分到更多收益' },
  { key: 'duration', label: '按角色与时长', note: '主机 1 / 副机 0.6 / 备机 0.3' },
]

function Opt(props: {
  type: 'radio' | 'checkbox'
  name?: string
  checked: boolean
  onChange: () => void
  label: string
  note?: string
}) {
  return (
    <label className="opt">
      <input type={props.type} name={props.name} checked={props.checked} onChange={props.onChange} />
      <span className="opt-text">
        <b>{props.label}</b>
        {props.note ? <i>{props.note}</i> : null}
      </span>
    </label>
  )
}

export default function Preferences() {
  const { prefs, set } = usePrefs()
  const { user } = useAuth()
  const navigate = useNavigate()
  const orderView = prefs.viewMode?.orders ?? 'table'
  const method = (prefs.costMethod as string) ?? 'times'
  const assist = prefs.pricingAssist !== false

  return (
    <div className="prefs-overlay">
      <div className="prefs-panel">
        <header className="prefs-head">
          <div>
            <b>偏好设置</b>
            <p className="muted">只影响你自己看到的样子，不动客户下单，也不改订单数据。</p>
          </div>
          <button className="icon-btn" onClick={() => navigate(-1)} aria-label="关闭">✕</button>
        </header>

        <div className="prefs-body">
          <Card>
            <div className="card-title">订单列表怎么展示</div>
            <div className="opt-list">
              {VIEWS.map((v) => (
                <Opt
                  key={v.key}
                  type="radio"
                  name="orderview"
                  checked={orderView === v.key}
                  onChange={() => set('viewMode', { ...(prefs.viewMode ?? {}), orders: v.key })}
                  label={v.label}
                  note={v.note}
                />
              ))}
            </div>
          </Card>

          <Card>
            <div className="card-title">设备收益怎么分摊</div>
            <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
              一张单的钱要在几台设备之间分。三种分法结论不一样，选你认的那种。
            </p>
            <div className="opt-list">
              {METHODS.map((m) => (
                <Opt
                  key={m.key}
                  type="radio"
                  name="costmethod"
                  checked={method === m.key}
                  onChange={() => set('costMethod', m.key)}
                  label={m.label}
                  note={m.note}
                />
              ))}
            </div>
          </Card>

          <Card>
            <div className="card-title">定价助手</div>
            <div className="opt-list">
              <Opt
                type="checkbox"
                checked={assist}
                onChange={() => set('pricingAssist', !assist)}
                label="核价时给我建议价与底线提醒"
                note="关掉后价格完全由你定，软件不再提示"
              />
            </div>
          </Card>

          <Card>
            <div className="card-title">数据</div>
            <div className="opt-list">
              <Opt type="checkbox" checked={false} onChange={() => exportPrefs()} label="导出设置" note="下载一个 json，换电脑时导回来" />
              <Opt type="checkbox" checked={false} onChange={() => importPrefs()} label="导入设置" note="选择之前导出的文件" />
              <Opt
                type="checkbox"
                checked={false}
                onChange={() => clearLocalCache()}
                label="清除本机缓存"
                note="页面显示异常时用。会退出登录，服务器数据不动"
              />
            </div>
          </Card>

          <Card>
            <div className="row" style={{ justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <b>{user?.nickname || user?.phone || '未登录'}</b>
                <p className="muted" style={{ fontSize: 12, margin: '2px 0 0' }}>
                  角色：{user?.role ?? '—'}
                </p>
              </div>
              <Button variant="primary" onClick={() => set('onboarded', true)}>
                标记为已完成首次设置
              </Button>
            </div>
          </Card>
        </div>
      </div>
      <div className="prefs-mask" onClick={() => navigate(-1)} />
    </div>
  )
}
