import { useEffect, useMemo, useState } from 'react'
import { api, type PhotoPackage } from '../api'
import { Button, Card, yuan } from '../ui'
import { getPref, setPref } from '../lib/prefs'

/**
 * 定价助手。
 *
 * 模型出处：《基于宏观经济与客群分层的二次元摄影动态定价模型研究》附录
 *   P_A（未成年）= (I×12% × CPI × K × 正态 × 意愿 × 议价 × 溢价) × 0.1  + C
 *   P_B（大学生）= (L×25%  × K × 意愿 × 议价 × 溢价)              × 0.1×1.2 + C
 *   P_C（社会人）= (W×8%   × K × 意愿 × 议价 × 溢价)              × 0.1×1.5 + C
 *   正片把 0.1 换成 0.333，并加后期成本
 *   均衡价 = P_A×0.4 + P_B×0.4 + P_C×0.2
 *
 * 界面只暴露三个旋钮（底线、产能、竞争力），其余参数收进"高级"，
 * 因为参数有二十个，全摊在页面上没人看得懂。
 */
type Chip<T> = { v: T; label: string; note?: string }




const CITY: Chip<string>[] = [
  { v: 't1', label: '一线', note: 'K 1.2' },
  { v: 'newt1', label: '新一线', note: 'K 1.1' },
  { v: 't2', label: '二线', note: 'K 1.0' },
  { v: 't3', label: '三线', note: 'K 0.9' },
  { v: 't4', label: '四线及以下', note: 'K 0.8' },
]
const CITY_K: Record<string, number> = { t1: 1.2, newt1: 1.1, t2: 1, t3: 0.9, t4: 0.8 }

const num = (v: unknown, d: number) => (Number.isFinite(Number(v)) ? Number(v) : d)

export default function Pricing() {
  const [assist, setAssist] = useState<boolean | null>(getPref<boolean | null>('pricingAssist', null))
  // 三个主旋钮
  const [floor, setFloor] = useState(num(getPref('pr.floor', 800), 800))
  const [capCz, setCapCz] = useState(num(getPref('pr.capC', 10), 10))
  const [capZp, setCapZp] = useState(num(getPref('pr.capZ', 3), 3))
  // 高级（折叠）
  const [income, setIncome] = useState(num(getPref('pr.income', 5000), 5000))
  const [student, setStudent] = useState(num(getPref('pr.student', 1800), 1800))
  const [wage, setWage] = useState(num(getPref('pr.wage', 7000), 7000))
  const [pir, setPir] = useState(num(getPref('pr.pir', 12), 12))
  const [city, setCity] = useState((getPref('pr.city', 'newt1') as string) ?? 'newt1')
  const [cpi, setCpi] = useState(num(getPref('pr.cpi', 100), 100))
  const [crash, setCrash] = useState(num(getPref('pr.crash', 0.02), 0.02))
  const [m2, setM2] = useState(num(getPref('pr.m2', 0.05), 0.05))
  const [m1, setM1] = useState(num(getPref('pr.m1', 0.05), 0.05))
  const [s1, setS1] = useState(num(getPref('pr.s1', 0.02), 0.02))
  const [will, setWill] = useState(num(getPref('pr.will', 0.9), 0.9))
  const [bargain, setBargain] = useState(num(getPref('pr.bargain', 0.9), 0.9))
  const [premium, setPremium] = useState(num(getPref('pr.premium', 1), 1))
  const [rigid, setRigid] = useState(num(getPref('pr.rigid', 50), 50))
  const [hourly, setHourly] = useState(num(getPref('pr.hourly', 60), 60))
  const [minPer, setMinPer] = useState(num(getPref('pr.minPer', 12), 12))
  const [retouch, setRetouch] = useState(num(getPref('pr.retouch', 9), 9))

  const [pkgs, setPkgs] = useState<PhotoPackage[]>([])
  const [msg, setMsg] = useState('')
  useEffect(() => {
    void api
      .site()
      .then((s) => setPkgs(s.packages ?? []))
      .catch(() => undefined)
  }, [])

  const m = useMemo(() => {
    const K = (1 / Math.max(0.5, pir)) * 0.6 + (CITY_K[city] ?? 1) * 0.4
    const RC = 1 + crash * 3 + m2 * 2 + m1 * 1.5 + s1
    const post = (hourly / 60) * minPer * retouch
    const base = K * (cpi / 100) * will * bargain * premium
    const f = (budget: number, coef: number, extra = 0) => (budget * base * coef) / RC + rigid + extra
    const mix = (a: number, b: number, c: number) => Math.round(a * 0.4 + b * 0.4 + c * 0.2)
    const cz = { minor: f(income * 0.12, 0.1), student: f(student * 0.25, 0.12), worker: f(wage * 0.08, 0.15) }
    const zp = {
      minor: f(income * 0.12, 0.333, post),
      student: f(student * 0.25, 0.4, post),
      worker: f(wage * 0.08, 0.5, post),
    }
    return {
      K,
      RC,
      post,
      cz: { ...cz, mixed: mix(cz.minor, cz.student, cz.worker) },
      zp: { ...zp, mixed: mix(zp.minor, zp.student, zp.worker) },
      floorCz: Math.round(floor / Math.max(1, capCz)),
      floorZp: Math.round(floor / Math.max(1, capZp)),
    }
  }, [pir, city, cpi, will, bargain, premium, crash, m2, m1, s1, rigid, hourly, minPer, retouch, income, student, wage, floor, capCz, capZp])

  const remember = () => {
    const pairs: Record<string, unknown> = {
      'pr.floor': floor, 'pr.capC': capCz, 'pr.capZ': capZp, 'pr.income': income, 'pr.student': student, 'pr.wage': wage, 'pr.pir': pir,
      'pr.city': city, 'pr.cpi': cpi, 'pr.crash': crash, 'pr.m2': m2, 'pr.m1': m1, 'pr.s1': s1,
      'pr.will': will, 'pr.bargain': bargain, 'pr.premium': premium, 'pr.rigid': rigid, 'pr.hourly': hourly, 'pr.minPer': minPer, 'pr.retouch': retouch,
    }
    for (const [k, v] of Object.entries(pairs)) setPref(k, v)
    setMsg('已保存，下次打开就是这套参数')
  }

  const apply = async (id: string, price: number, name: string) => {
    if (!window.confirm(`把「${name}」改成 ${yuan(price)}？提交后小程序立刻生效。`)) return
    try {
      await api.patchPackage(id, { price })
      setPkgs((prev) => prev.map((p) => (p.id === id ? { ...p, price } : p)))
      setMsg(`已更新「${name}」为 ${yuan(price)}`)
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '更新失败')
    }
  }

  // 只有单人正片、单人场照的现价与模型口径对得上（单价 = 一单），其余不参与对比
  const SINGLE_IDS = ['pkg-zp-single', 'pkg-cz-single']
  const compare = pkgs.filter(
    (p) => SINGLE_IDS.includes(p.id) || ((p.headcountBand ?? 'single') === 'single' && !p.perPerson),
  )
  const others = pkgs.filter((p) => !compare.includes(p))

  if (assist === null) {
  return (
      <div className="stack">
        <header className="page-head">
          <div>
            <h1 className="page-title">定价助手</h1>
            <p className="page-desc">帮你核价。第一次用，先决定开不开。</p>
          </div>
        </header>
        <Card>
          <div className="card-title">要不要开定价助手？</div>
          <p className="muted" style={{ fontSize: 13, lineHeight: 1.7 }}>
            开：给你一个建议价，并提醒有没有低于你的日薪底线。
            <br />
            不开：价格完全由你定，软件不再提示。
          </p>
          <div className="row-actions" style={{ marginTop: 12 }}>
            <Button variant="primary" onClick={() => { setAssist(true); setPref('pricingAssist', true) }}>开</Button>
            <Button onClick={() => { setAssist(false); setPref('pricingAssist', false) }}>不开</Button>
          </div>
        </Card>
      </div>
    )
  }
  if (!assist) {
    return (
      <div className="stack">
        <header className="page-head">
          <div>
            <h1 className="page-title">定价助手</h1>
            <p className="page-desc">你选了不开，价格由你自己定。</p>
          </div>
          <Button onClick={() => { setAssist(true); setPref('pricingAssist', true) }}>重新开启</Button>
        </header>
      </div>
    )
  }

  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <h1 className="page-title">定价助手</h1>
          <p className="page-desc">先给结论，三个旋钮调到你满意，剩下的参数在「高级」里。</p>
        </div>
        <Button onClick={remember}>保存参数</Button>
      </header>

      {/* 结论 */}
      <Card>
        <div className="card-title">建议价</div>
        <div className="verdict">
          <div className="v-item cz">
            <div className="v-label">场照（30–60 分钟）</div>
            <div className="v-value">{yuan(m.cz.mixed * 100)}</div>
            <div className="v-note">你的单场底线 {yuan(m.floorCz * 100)}</div>
          </div>
          <div className="v-item zp">
            <div className="v-label">正片（约 2 小时，含后期）</div>
            <div className="v-value">{yuan(m.zp.mixed * 100)}</div>
            <div className="v-note">你的单场底线 {yuan(m.floorZp * 100)}，后期成本 {yuan(m.post * 100)}</div>
          </div>
        </div>
        <p className="field-hint">
          漫展这类混合客群按 未成年 40% / 大学生 40% / 社会人 20% 加权。低于底线时会提醒你。
        </p>
      </Card>

      {/* 三个旋钮 */}
      <Card>
        <div className="card-title">先调这三个</div>
        <div className="form-grid">
          <label className="field">
            <span className="field-label">一天最少要挣多少</span>
            <input className="input" value={floor} onChange={(e) => setFloor(num(e.target.value, 0))} />
            <span className="field-hint">按天算，软件自己折算到单场</span>
          </label>
          <label className="field">
            <span className="field-label">一天最多几场场照</span>
            <input className="input" value={capCz} onChange={(e) => setCapCz(num(e.target.value, 1))} />
          </label>
          <label className="field">
            <span className="field-label">一天最多几场正片</span>
            <input className="input" value={capZp} onChange={(e) => setCapZp(num(e.target.value, 1))} />
          </label>
        </div>

        <p className="field-hint">
          客户急不急这类判断不在这里选：意愿 0.9 / 议价 0.9 / 溢价 1.0 按中性算，要改去下面「高级参数」。
        </p>
      </Card>

      {/* 高级 */}
      <details className="adv">
        <summary>高级参数（城市收入、风险率、后期成本）</summary>
        <div className="form-grid">
          <label className="field"><span className="field-label">城市等级</span>
            <div className="chips">
              {CITY.map((c) => (
                <button key={c.v} className={`chip ${city === c.v ? 'active' : ''}`} onClick={() => setCity(c.v)} title={c.note}>
                  {c.label}
                </button>
              ))}
            </div>
          </label>
          <label className="field"><span className="field-label">城镇居民月均可支配收入 I</span>
            <input className="input" value={income} onChange={(e) => setIncome(num(e.target.value, 0))} /></label>
          <label className="field"><span className="field-label">大学生月均生活费 L</span>
            <input className="input" value={student} onChange={(e) => setStudent(num(e.target.value, 0))} /></label>
          <label className="field"><span className="field-label">当地社平工资 W</span>
            <input className="input" value={wage} onChange={(e) => setWage(num(e.target.value, 0))} /></label>
          <label className="field"><span className="field-label">房价收入比</span>
            <input className="input" value={pir} onChange={(e) => setPir(num(e.target.value, 1))} /></label>
          <label className="field"><span className="field-label">CPI</span>
            <input className="input" value={cpi} onChange={(e) => setCpi(num(e.target.value, 100))} /></label>
          <label className="field"><span className="field-label">客户意愿系数（0.7–1.3）</span>
            <input className="input" value={will} onChange={(e) => setWill(num(e.target.value, 0.9))} /></label>
          <label className="field"><span className="field-label">议价系数（0.8–1.0）</span>
            <input className="input" value={bargain} onChange={(e) => setBargain(num(e.target.value, 0.9))} /></label>
          <label className="field"><span className="field-label">营销溢价（1.0–1.3）</span>
            <input className="input" value={premium} onChange={(e) => setPremium(num(e.target.value, 1))} /></label>
          <label className="field"><span className="field-label">翻车率</span>
            <input className="input" value={crash} onChange={(e) => setCrash(num(e.target.value, 0))} /></label>
          <label className="field"><span className="field-label">短期问题率 M2</span>
            <input className="input" value={m2} onChange={(e) => setM2(num(e.target.value, 0))} /></label>
          <label className="field"><span className="field-label">中期问题率 M1</span>
            <input className="input" value={m1} onChange={(e) => setM1(num(e.target.value, 0))} /></label>
          <label className="field"><span className="field-label">瞬时问题率 S1</span>
            <input className="input" value={s1} onChange={(e) => setS1(num(e.target.value, 0))} /></label>
          <label className="field"><span className="field-label">刚性成本（元/单）</span>
            <input className="input" value={rigid} onChange={(e) => setRigid(num(e.target.value, 0))} /></label>
          <label className="field"><span className="field-label">后期时薪（元/小时）</span>
            <input className="input" value={hourly} onChange={(e) => setHourly(num(e.target.value, 0))} /></label>
          <label className="field"><span className="field-label">每张精修分钟</span>
            <input className="input" value={minPer} onChange={(e) => setMinPer(num(e.target.value, 0))} /></label>
          <label className="field"><span className="field-label">精修张数</span>
            <input className="input" value={retouch} onChange={(e) => setRetouch(num(e.target.value, 0))} /></label>
        </div>
        <p className="field-hint">
          K = {m.K.toFixed(3)}（城市系数）· RC = {m.RC.toFixed(2)}（风险系数）· 后期 {yuan(m.post * 100)}/单
        </p>
      </details>

      {/* 分客群 */}
      <Card>
        <div className="card-title">按客群看</div>
        <table className="table">
          <thead>
            <tr>
              <th>客群</th>
              <th>场照</th>
              <th>正片</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>未成年（家长付费）</td>
              <td>{yuan(Math.round(m.cz.minor) * 100)}</td>
              <td>{yuan(Math.round(m.zp.minor) * 100)}</td>
            </tr>
            <tr>
              <td>大学生</td>
              <td>{yuan(Math.round(m.cz.student) * 100)}</td>
              <td>{yuan(Math.round(m.zp.student) * 100)}</td>
            </tr>
            <tr>
              <td>社会人</td>
              <td>{yuan(Math.round(m.cz.worker) * 100)}</td>
              <td>{yuan(Math.round(m.zp.worker) * 100)}</td>
            </tr>
            <tr>
              <td><b>漫展混合（40/40/20）</b></td>
              <td><b>{yuan(m.cz.mixed * 100)}</b></td>
              <td><b>{yuan(m.zp.mixed * 100)}</b></td>
            </tr>
          </tbody>
        </table>
      </Card>

      {/* 对比 */}
      <Card>
        <div className="card-title">跟现在的套餐比（只比单价能对上的两个）</div>
        <table className="table">
          <thead>
            <tr>
              <th>套餐</th>
              <th>现价</th>
              <th>建议</th>
              <th>差额</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {compare.map((p) => {
              const isCz = (p.serviceType ?? ((p.durationMin ?? 120) <= 60 ? 'changzhao' : 'zhengpian')) === 'changzhao'
              const suggest = (isCz ? m.cz.mixed : m.zp.mixed) * 100
              const diff = suggest - p.price
              return (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{yuan(p.price)}</td>
                  <td><b>{yuan(suggest)}</b></td>
                  <td style={{ color: diff >= 0 ? 'var(--sage)' : 'var(--danger)' }}>
                    {diff >= 0 ? '+' : '−'}
                    {yuan(Math.abs(diff))}
                  </td>
                  <td>
                    <button className="link-btn" onClick={() => void apply(p.id, Math.round(suggest), p.name)}>
                      采用
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {msg ? <p className="ok-text">{msg}</p> : null}
        <p className="field-hint">
          只比「单人正片」「单人场照」：团片是按人数的单价、双人是第二个人的边际成本，公式里都没有这一项，硬比会得出错的结论。
          {others.length > 0 ? `（另有 ${others.length} 个多人/团片套餐不参与对比：${others.map((p) => p.name).join('、')}）` : ''}
        </p>
        <p className="field-hint">
          模型价只是建议。QTNA-01 里的 ±35% 城市红线要等基准价表补齐才能开，现在没有。
        </p>
      </Card>
    </div>
  )
}
