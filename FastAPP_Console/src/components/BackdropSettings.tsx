/**
 * 设置页「背景与壁纸」的行内容（0.6.2 组件化）。
 *
 * 形态：一组 `label | 控件` 的 Field 行，嵌在「我的设置 → 背景与壁纸」Card 里；
 * 与外观/窗口/数据各区的行长得一样。所有控件来自 src/ui.tsx（Field/Segmented/Button）。
 *
 * 持久化：写 `user_prefs.backdrop`（媒体选择）与 `user_prefs.settings.appearance`
 * （观感参数），走 lib/prefs 的防抖 + 服务端同步。
 * 文件本身进不了 prefs：object URL 只活当前会话，这点在界面上直说，不假装持久化。
 */
import { useRef, type ChangeEvent } from 'react'
import { Button, Field, Segmented } from '../ui'
import {
  BACKDROP_DEFAULT,
  clearBackdropFile,
  putBackdropFile,
  saveBackdrop,
  useBackdrop,
  useBackdropFile,
  type BackdropConfig,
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

type RangeKey = 'blur' | 'dim' | 'opacity' | 'glass' | 'liquid'

const RANGES: { key: RangeKey; label: string; hint: string; min: number; max: number; format: (cfg: BackdropConfig) => string; toValue: (cfg: BackdropConfig) => number; patch: (n: number) => Partial<BackdropConfig> }[] = [
  {
    key: 'blur',
    label: '玻璃模糊',
    hint: '毛玻璃的 backdrop-filter 半径。0 = 只半透明不模糊。',
    min: 0,
    max: 40,
    format: (cfg) => `${cfg.blur}px`,
    toValue: (cfg) => cfg.blur,
    patch: (n) => ({ blur: n }),
  },
  {
    key: 'dim',
    label: '背景暗度',
    hint: '压在壁纸上的遮罩。字看不清就加一点，别把照片压死；极简模式至少 35%。',
    min: 25,
    max: 80,
    format: (cfg) => `${Math.round(cfg.dim * 100)}%`,
    toValue: (cfg) => Math.round(cfg.dim * 100),
    patch: (n) => ({ dim: n / 100 }),
  },
  {
    key: 'opacity',
    label: '壁纸不透明度',
    hint: '100 = 壁纸原样；往下调壁纸更透（露出更深底色）。',
    min: 0,
    max: 100,
    format: (cfg) => `${cfg.opacity}%`,
    toValue: (cfg) => cfg.opacity,
    patch: (n) => ({ opacity: n }),
  },
  {
    key: 'glass',
    label: '面板不透明度',
    hint: '玻璃面浓度；越高越实、壁纸越不明显（最低 72%，保证字看得清）。',
    min: 70,
    max: 100,
    format: (cfg) => `${Math.round(cfg.glass * 100)}%`,
    toValue: (cfg) => Math.round(cfg.glass * 100),
    patch: (n) => ({ glass: n / 100 }),
  },
  {
    key: 'liquid',
    label: '液态玻璃强度',
    hint: '壁纸层上再叠一层轻微模糊 + 饱和度提升 + 极淡高光。0 = 直接贴图。',
    min: 0,
    max: 100,
    format: (cfg) => String(cfg.liquid),
    toValue: (cfg) => cfg.liquid,
    patch: (n) => ({ liquid: n }),
  },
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
    <div className="settings-fields">
      <Field
        layout="inline"
        label="背景来源"
        hint="无 = 默认外观；壁纸文件只在本次打开期间有效（不会写进设置）。"
      >
        <Segmented value={cfg.kind} options={KINDS} onChange={pickKind} ariaLabel="背景来源" />
      </Field>

      {cfg.kind === 'color' ? (
        <Field layout="inline" label="背景色">
          <input
            type="color"
            className="settings-color"
            value={cfg.color}
            onChange={(e) => saveBackdrop({ color: e.target.value })}
            aria-label="背景色"
          />
          <span className="settings-val">{cfg.color}</span>
        </Field>
      ) : null}

      {cfg.kind !== 'steam' ? (
        <Field
          layout="inline"
          label="图片 / 视频文件"
          hint={
            cfg.name
              ? `已选：${cfg.name}`
              : '支持常见图片与视频格式；重开软件需要重选，换电脑不会带过去。'
          }
        >
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*"
            className="wp-file-input"
            onChange={onFile}
          />
          <Button size="md" onClick={() => fileRef.current?.click()}>
            选择文件…
          </Button>
          {url ? (
            <Button
              size="md"
              variant="ghost"
              onClick={() => {
                clearBackdropFile()
                saveBackdrop({ kind: 'none', name: '' })
              }}
            >
              清除壁纸
            </Button>
          ) : null}
          {fileLost ? (
            <span className="field-hint wp-warn">
              上次选的「{cfg.name || '文件'}」只在上次打开的窗口里有效，需要重新选一次（浏览器不会把本地文件存进设置里）。
            </span>
          ) : null}
        </Field>
      ) : null}

      {cfg.kind === 'steam' ? (
        <Field
          layout="inline"
          label="Steam 壁纸"
          hint="从本机 Wallpaper Engine 库里选一张，按类型列出扫描结果。仅读取扫描到的壁纸库目录（Wallpaper Engine 主目录与创意工坊 431960），不访问硬盘其它位置；重新扫描后新发现的库目录会自动放开。"
        >
          <SteamLibrary />
        </Field>
      ) : null}

      {RANGES.map((r) => (
        <Field key={r.key} layout="inline" label={r.label} hint={r.hint}>
          <input
            className="wp-range settings-range"
            type="range"
            min={r.min}
            max={r.max}
            step={1}
            value={r.toValue(cfg)}
            onChange={(e) => saveBackdrop(r.patch(Number(e.target.value)))}
            aria-label={r.label}
          />
          <span className="settings-val">{r.format(cfg)}</span>
        </Field>
      ))}

      <Field layout="inline" label="恢复默认" hint="壁纸关闭时以上参数完全不影响界面。">
        <Button size="md" variant="ghost" onClick={resetAll}>
          恢复默认
        </Button>
      </Field>
    </div>
  )
}
