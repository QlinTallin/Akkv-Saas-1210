/**
 * 设置页「背景与壁纸」的行内容（0.5.1 重排）。
 *
 * 形态：不再是一张折叠大卡，而是一组 `label | 控件` 的紧凑行（dl/settings-rows），
 * 直接嵌在「背景与壁纸」分区里 —— 与外观/窗口/数据三个分区的行长得一样。
 *
 * 持久化：写 `user_prefs.backdrop`（媒体选择）与 `user_prefs.settings.appearance`
 * （观感参数），走 lib/prefs 的防抖 + 服务端同步。
 * 文件本身进不了 prefs：object URL 只活当前会话，这点在界面上直说，不假装持久化。
 */
import { useRef, type ChangeEvent } from 'react'
import { Button } from '../ui'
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
  { value: 'steam', label: 'Steam 壁纸库' },
]

export function BackdropSettings() {
  const cfg = useBackdrop()
  const url = useBackdropFile()
  const fileRef = useRef<HTMLInputElement>(null)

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

  return (
    <dl className="settings-rows">
      {/* ① 背景来源 */}
      <div className="settings-row is-block">
        <dt>
          背景来源
          <small>无 = 默认外观；壁纸文件只在本次打开期间有效（不会写进设置）。</small>
        </dt>
        <dd>
          <div className="segmented" role="group" aria-label="背景来源">
            {KINDS.map((k) => (
              <button
                type="button"
                key={k.value}
                className={cfg.kind === k.value ? 'on' : ''}
                onClick={() => pickKind(k.value)}
              >
                {k.label}
              </button>
            ))}
          </div>
        </dd>
      </div>

      {cfg.kind === 'color' ? (
        <div className="settings-row">
          <dt>背景色</dt>
          <dd>
            <input
              type="color"
              className="settings-color"
              value={cfg.color}
              onChange={(e) => saveBackdrop({ color: e.target.value })}
              aria-label="背景色"
            />
            <span className="settings-val">{cfg.color}</span>
          </dd>
        </div>
      ) : null}

      {cfg.kind !== 'steam' ? (
        <div className="settings-row is-block">
          <dt>
            图片 / 视频文件
            <small>
              {cfg.name ? `已选：${cfg.name}` : '支持常见图片与视频格式；重开软件需要重选，换电脑不会带过去。'}
            </small>
          </dt>
          <dd>
            <input
              ref={fileRef}
              type="file"
              accept="image/*,video/*"
              className="wp-file-input"
              onChange={onFile}
            />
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
            {fileLost ? (
              <span className="field-hint wp-warn">
                上次选的「{cfg.name || '文件'}」只在上次打开的窗口里有效，需要重新选一次（浏览器不会把本地文件
                存进设置里）。
              </span>
            ) : null}
          </dd>
        </div>
      ) : null}

      {cfg.kind === 'steam' ? (
        <div className="settings-row is-block">
          <dt>
            Steam 壁纸
            <small>从本机 Wallpaper Engine 库里选一张，按类型列出扫描结果。</small>
          </dt>
          <dd>
            <SteamLibrary />
          </dd>
        </div>
      ) : null}

      {/* ② 画面调节 */}
      <div className="settings-row">
        <dt>
          玻璃模糊
          <small>毛玻璃的 backdrop-filter 半径。0 = 只半透明不模糊。</small>
        </dt>
        <dd>
          <input
            className="wp-range settings-range"
            type="range"
            min={0}
            max={40}
            step={1}
            value={cfg.blur}
            onChange={(e) => saveBackdrop({ blur: Number(e.target.value) })}
            aria-label="玻璃模糊"
          />
          <span className="settings-val">{cfg.blur}px</span>
        </dd>
      </div>

      <div className="settings-row">
        <dt>
          背景暗度
          <small>压在壁纸上的遮罩。字看不清就加一点，别把照片压死；极简模式至少 35%。</small>
        </dt>
        <dd>
          <input
            className="wp-range settings-range"
            type="range"
            min={25}
            max={80}
            step={1}
            value={Math.round(cfg.dim * 100)}
            onChange={(e) => saveBackdrop({ dim: Number(e.target.value) / 100 })}
            aria-label="背景暗度"
          />
          <span className="settings-val">{Math.round(cfg.dim * 100)}%</span>
        </dd>
      </div>

      <div className="settings-row">
        <dt>
          壁纸不透明度
          <small>100 = 壁纸原样；往下调壁纸更透（露出更深底色）。</small>
        </dt>
        <dd>
          <input
            className="wp-range settings-range"
            type="range"
            min={0}
            max={100}
            step={1}
            value={cfg.opacity}
            onChange={(e) => saveBackdrop({ opacity: Number(e.target.value) })}
            aria-label="壁纸不透明度"
          />
          <span className="settings-val">{cfg.opacity}%</span>
        </dd>
      </div>

      <div className="settings-row">
        <dt>
          面板不透明度
          <small>玻璃面浓度；越高越实、壁纸越不明显（最低 72%，保证字看得清）。</small>
        </dt>
        <dd>
          <input
            className="wp-range settings-range"
            type="range"
            min={70}
            max={100}
            step={1}
            value={Math.round(cfg.glass * 100)}
            onChange={(e) => saveBackdrop({ glass: Number(e.target.value) / 100 })}
            aria-label="面板不透明度"
          />
          <span className="settings-val">{Math.round(cfg.glass * 100)}%</span>
        </dd>
      </div>

      <div className="settings-row">
        <dt>
          液态玻璃强度
          <small>壁纸层上再叠一层轻微模糊 + 饱和度提升 + 极淡高光。0 = 直接贴图。</small>
        </dt>
        <dd>
          <input
            className="wp-range settings-range"
            type="range"
            min={0}
            max={100}
            step={1}
            value={cfg.liquid}
            onChange={(e) => saveBackdrop({ liquid: Number(e.target.value) })}
            aria-label="液态玻璃强度"
          />
          <span className="settings-val">{cfg.liquid}</span>
        </dd>
      </div>

      <div className="settings-row">
        <dt>
          恢复默认
          <small>壁纸关闭时以上参数完全不影响界面。</small>
        </dt>
        <dd>
          <Button variant="ghost" onClick={resetAll}>
            恢复默认
          </Button>
        </dd>
      </div>
    </dl>
  )
}
