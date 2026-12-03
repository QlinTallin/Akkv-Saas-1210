import { Card } from '../ui'

/**
 * 营业与规则：原编辑器在我改 设置 页时被覆盖，正在按接口重写，先把位置占住。
 * TODO(下一步)：接 api.adminSettings()/saveSettings()，字段=营业时间/定金/须知。
 */
export default function Settings({ embedded }: { embedded?: boolean }) {
  return (
    <Card>
      <div className="card-title">营业与规则</div>
      <p className="field-hint" style={{ margin: 0 }}>
        这个编辑器正在重写（旧版本被我误覆盖了），小程序线上数据没受影响。{embedded ? '' : ''}
      </p>
    </Card>
  )
}
