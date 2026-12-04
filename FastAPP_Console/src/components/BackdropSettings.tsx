/**
 * 设置页「外观与壁纸」—— 拆解插件后落地的可调参数。
 *
 * 形态（照客户要求）：
 *   - 外层默认**折叠**：只有一行标题 + 箭头，别一进设置页就摊一大片；
 *   - 展开后内部**竖排若干可折叠小块**（背景来源 / 画面调节 / 玻璃），
 *     每块展开时内部**横向两列** —— 小屏/窄屏才一列到底，桌面端横向浪费不起。
 *
 * 持久化：写 `user_prefs.backdrop`（自由 JSON，走 lib/prefs 的防抖 + 服务端同步）。
 * 文件本身进不了 prefs：object URL 只活当前会话，这点在界面上直说，不假装持久化。
 */
import { useRef, useState, type ChangeEvent } from 'react'
import { Button, Card } from '../ui'
import {
  BACKDROP_DEFAULT,
  clearBackdropFile,
  putBackdropFile,
  saveBackdrop,
  useBackdrop,
  useBackdropFile,
  type BackdropKind,
} from './Backdrop'
import { SteamLibrary } from './SteamLibrary'

const KINDS: { value: BackdropKind; label: string }[] = [
  { value: 'none', label: '无' },
  { value: 'image', label: '图片' },
  { value: 'video', label: '视频' },
  { value: 'color', label: '纯色' },
  { value: 'steam', label: 'Wallpaper Engine' },
]

type BlockId = 'source' | 'tune' | 'glass'

function BlockHead({
  title,
  hint,
  open,
  onToggle,
}: {
  title: string
  hint: string
  open: boolean
  onToggle: () => void
}) {
  return (
    <button type="button" className={`wp-block-head ${open ? 'open' : ''}`} onClick={onToggle} aria-expanded={open}>
      <span className="wp-block-title">{title}</span>
      <span className="wp-block-hint">{hint}</span>
      <span className="wp-chev" aria-hidden="true">
        {open ? '▾' : '▸'}
      </span>
    </button>
  )
}

export function BackdropSettings() {
  const cfg = useBackdrop()
  const url = useBackdropFile()
  const fileRef = useRef<HTMLInputElement>(null)

  // 外层默认折叠
  const [open, setOpen] = useState(false)
  const [blocks, setBlocks] = useState<Record<BlockId, boolean>>({ source: true, tune: true, glass: true })

  const toggleBlock = (id: BlockId) => setBlocks((prev) => ({ ...prev, [id]: !prev[id] }))

  /** 来源切换：选文件类（图片/视频）清掉上一次的 object URL，避免 URL 泄漏 */
  function pickKind(kind: BackdropKind) {
    if (kind === 'image' || kind === 'video') {
      // 已经是这一类且文件还在：别把用户刚选好的文件清掉
      if (cfg.kind === kind && url) return
      clearBackdropFile()
      saveBackdrop({ kind, name: '' })
    } else {
      saveBackdrop({ kind })
    }
  }

  function onFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    if (f) putBackdropFile(f)
    // 同一个文件连选两次也要触发 onChange
    e.target.value = ''
  }

  function resetAll() {
    clearBackdropFile()
    saveBackdrop(BACKDROP_DEFAULT)
  }

  const fileKind = cfg.kind === 'image' || cfg.kind === 'video'
  const fileLost = fileKind && !url

  const summary =
    cfg.kind === 'none'
      ? '未开启（默认外观）'
      : cfg.kind === 'color'
        ? '纯色背景'
        : cfg.kind === 'steam'
          ? `Wallpaper Engine · ${cfg.steam?.title || '未选择'}`
          : `${cfg.kind === 'video' ? '视频' : '图片'} · ${cfg.name || '未选择文件'}`

  return (
    <Card className="wp-card">
      <button type="button" className={`wp-head ${open ? 'open' : ''}`} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="wp-head-t">外观与壁纸</span>
        <span className="wp-head-hint">{summary}</span>
        <span className="wp-chev" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      </button>

      {open ? (
        <div className="wp-body">
          <div className="wp-blocks">
            {/* ① 背景来源 */}
            <section className="wp-block">
              <BlockHead
                title="背景来源"
                hint="无 / 图片 / 视频 / 纯色 / Wallpaper Engine 库"
                open={blocks.source}
                onToggle={() => toggleBlock('source')}
              />
              {blocks.source ? (
                <>
                <div className="wp-cols">
                  <div className="field">
                    <span className="field-label">用哪种背景</span>
                    <div className="wp-kinds" role="group" aria-label="背景来源">
                      {KINDS.map((k) => (
                        <button
                          type="button"
                          key={k.value}
                          className={`wp-kind ${cfg.kind === k.value ? 'active' : ''}`}
                          onClick={() => pickKind(k.value)}
                        >
                          {k.label}
                        </button>
                      ))}
                    </div>
                    {cfg.kind === 'color' ? (
                      <label className="wp-color">
                        <input type="color" value={cfg.color} onChange={(e) => saveBackdrop({ color: e.target.value })} />
                        <span>背景色 {cfg.color}</span>
                      </label>
                    ) : cfg.kind === 'steam' ? (
                      <span className="field-hint">从本机 Wallpaper Engine 库里选一张，下面按类型列出扫描结果。</span>
                    ) : (
                      <span className="field-hint">纯色背景不需要选文件。</span>
                    )}
                  </div>

                  {cfg.kind !== 'steam' ? (
                    <div className="field">
                    <span className="field-label">图片 / 视频文件</span>
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/*,video/*"
                      className="wp-file-input"
                      onChange={onFile}
                    />
                    <div className="row wrap" style={{ gap: 8 }}>
                      <Button onClick={() => fileRef.current?.click()}>选择文件…</Button>
                      {url ? (
                        <Button
                          variant="ghost"
                          onClick={() => {
                            clearBackdropFile()
                            saveBackdrop({ kind: 'none', name: '' })
                          }}
                        >
                          清除
                        </Button>
                      ) : null}
                    </div>
                    {cfg.name ? <span className="field-hint">已选：{cfg.name}</span> : null}
                    {fileLost ? (
                      <span className="field-hint wp-warn">
                        上次选的「{cfg.name || '文件'}」只在上次打开的窗口里有效，需要重新选一次（浏览器不会把本地文件
                        存进设置里）。
                      </span>
                    ) : (
                      <span className="field-hint">文件只在这次打开期间有效，重开软件需要重选；换电脑不会带过去。</span>
                    )}
                    </div>
                  ) : null}
                </div>
                {cfg.kind === 'steam' ? <SteamLibrary /> : null}
                </>
              ) : null}
            </section>

            {/* ② 画面调节 */}
            <section className="wp-block">
              <BlockHead
                title="画面调节"
                hint="模糊 0–40px · 暗化 0–80% · 不透明度 0–100 · 文字对比 0–100"
                open={blocks.tune}
                onToggle={() => toggleBlock('tune')}
              />
              {blocks.tune ? (
                <div className="wp-cols">
                  <label className="wp-slider">
                    <span className="field-label">
                      玻璃模糊 <b>{cfg.blur}px</b>
                    </span>
                    <input
                      className="wp-range"
                      type="range"
                      min={0}
                      max={40}
                      step={1}
                      value={cfg.blur}
                      onChange={(e) => saveBackdrop({ blur: Number(e.target.value) })}
                    />
                    <span className="field-hint">毛玻璃的 backdrop-filter 半径。0 = 只半透明不模糊。</span>
                  </label>
                  <label className="wp-slider">
                    <span className="field-label">
                      背景暗化 <b>{Math.round(cfg.dim * 100)}%</b>
                    </span>
                    <input
                      className="wp-range"
                      type="range"
                      min={0}
                      max={80}
                      step={1}
                      value={Math.round(cfg.dim * 100)}
                      onChange={(e) => saveBackdrop({ dim: Number(e.target.value) / 100 })}
                    />
                    <span className="field-hint">压在壁纸上的黑色遮罩。字看不清就加一点，别把照片压死。</span>
                  </label>
                  <label className="wp-slider">
                    <span className="field-label">
                      壁纸不透明度 <b>{cfg.opacity}%</b>
                    </span>
                    <input
                      className="wp-range"
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={cfg.opacity}
                      onChange={(e) => saveBackdrop({ opacity: Number(e.target.value) })}
                    />
                    <span className="field-hint">
                      100 = 壁纸原样。往下调壁纸更透（露出更深底色），想再压一层就这么降。
                    </span>
                  </label>
                  <label className="wp-slider">
                    <span className="field-label">
                      文字对比度 <b>{cfg.text}</b>
                    </span>
                    <input
                      className="wp-range"
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={cfg.text}
                      onChange={(e) => saveBackdrop({ text: Number(e.target.value) })}
                    />
                    <span className="field-hint">
                      给玻璃面加一层极淡的白纱 + 文字投影；觉得字和背景糊在一起就往上加（默认 60）。
                    </span>
                  </label>
                </div>
              ) : null}
            </section>

            {/* ③ 玻璃 */}
            <section className="wp-block">
              <BlockHead
                title="玻璃"
                hint="不透明度 40–100% · 液态玻璃 0–100"
                open={blocks.glass}
                onToggle={() => toggleBlock('glass')}
              />
              {blocks.glass ? (
                <div className="wp-cols">
                  <label className="wp-slider">
                    <span className="field-label">
                      玻璃不透明度 <b>{Math.round(cfg.glass * 100)}%</b>
                    </span>
                    <input
                      className="wp-range"
                      type="range"
                      min={40}
                      max={100}
                      step={1}
                      value={Math.round(cfg.glass * 100)}
                      onChange={(e) => saveBackdrop({ glass: Number(e.target.value) / 100 })}
                    />
                    <span className="field-hint">卡片/侧栏/顶栏的半透明底色浓度；越高越实、背景越不明显。</span>
                  </label>
                  <label className="wp-slider">
                    <span className="field-label">
                      液态玻璃强度 <b>{cfg.liquid}</b>
                    </span>
                    <input
                      className="wp-range"
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={cfg.liquid}
                      onChange={(e) => saveBackdrop({ liquid: Number(e.target.value) })}
                    />
                    <span className="field-hint">
                      壁纸层上再叠一层"液态玻璃"：轻微模糊 + 饱和度提升 + 极淡高光。0 = 直接贴图，30 = 默认。
                    </span>
                  </label>
                  <div className="field">
                    <span className="field-label">说明</span>
                    <p className="field-hint" style={{ marginTop: 0 }}>
                      壁纸关闭时这些玻璃完全不生效，界面保持原样；参数存到你的账号，换电脑也带得走（文件除外）。
                    </p>
                    <Button onClick={resetAll}>恢复默认</Button>
                  </div>
                </div>
              ) : null}
            </section>
          </div>
        </div>
      ) : null}
    </Card>
  )
}
