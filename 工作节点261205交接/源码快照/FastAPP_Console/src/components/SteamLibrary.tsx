/**
 * 「外观与壁纸 → 背景来源 → Wallpaper Engine 库」。
 *
 * 数据来自 Rust 命令 `scan_wallpapers`（只读扫描 Steam 库里的 WE 项目与创意工坊）。
 * 这里只负责展示与选择：
 *   - video / web / image：点一下直接应用；
 *   - scene：点一下会真的用 vendor/webwallgl 试渲染。渲染不出来时列表项明确写
 *     「场景类暂不支持（需要完整引擎）」，不拿默认壁纸糊弄。
 *
 * 自带一张「渲染管线自检」：vendor 里的 default-wallpaper 是纯静态页，
 * 能在这里动，说明打包后的 WebView 加载 vendor 资源、跑 rAF/CSS 动画没问题。
 */
import { useCallback, useEffect, useState } from 'react'
import { Button } from '../ui'
import {
  convertFileSrc,
  fmtSize,
  isDesktop,
  isPlayable,
  sceneReason,
  scanWallpapers,
  TYPE_LABEL,
  workshopOnlyWarning,
  type WallpaperItem,
  type WallpaperPick,
  type WallpaperScan,
} from '../lib/wallpaper'
import { saveBackdrop, useBackdrop, useSceneSupport } from './Backdrop'

function toPick(item: WallpaperItem): WallpaperPick {
  return {
    dir: item.dir,
    file: item.file ?? '',
    type: item.type,
    title: item.title,
    preview: item.preview ?? '',
    workshopid: item.workshopid,
    size: item.size,
  }
}

function Thumb({ item }: { item: WallpaperItem }) {
  const src = item.preview || item.file || ''
  if (!src) {
    return <div className="wp-steam-thumb wp-steam-thumb-empty">无预览</div>
  }
  return <img className="wp-steam-thumb" src={convertFileSrc(src)} alt="" loading="lazy" />
}

export function SteamLibrary() {
  const cfg = useBackdrop()
  const sceneSupport = useSceneSupport()
  const [scan, setScan] = useState<WallpaperScan | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selfTest, setSelfTest] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const r = await scanWallpapers()
      setScan(r)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setScan(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  function apply(item: WallpaperItem) {
    if (!isPlayable(item)) return
    if (item.type === 'scene' && sceneSupport === 'failed') return
    saveBackdrop({ kind: 'steam', steam: toPick(item) })
  }

  const items = scan?.items ?? []
  const onlyWorkshop = scan ? workshopOnlyWarning(scan) : ''
  const counts = items.reduce<Record<string, number>>((acc, it) => {
    acc[it.type] = (acc[it.type] ?? 0) + 1
    return acc
  }, {})

  return (
    <div className="wp-steam">
      <div className="wp-steam-bar">
        <div className="wp-steam-summary">
          {loading
            ? '正在扫描本机 Wallpaper Engine 库…'
            : error
              ? '扫描失败'
              : scan
                ? scan.weFound
                  ? `找到 ${items.length} 张壁纸 · 场景 ${counts.scene ?? 0} / 视频 ${counts.video ?? 0} / 网页 ${
                      counts.web ?? 0
                    } / 图片 ${counts.image ?? 0}${counts.application ? ` / 程序 ${counts.application}` : ''}（本地 ${
                      scan.projectItems
                    } · 创意工坊 ${scan.workshopProjects} / ${scan.workshopItems} 个条目）${
                      scan.mainFound ? '' : ' · 未装主程序'
                    }`
                  : '没找到 Wallpaper Engine'
                : '尚未扫描'}
        </div>
        <Button size="md" variant="ghost" onClick={() => void refresh()} disabled={loading}>
          {loading ? '扫描中…' : '重新扫描'}
        </Button>
        <Button size="md" variant="ghost" onClick={() => setSelfTest((v) => !v)}>
          {selfTest ? '收起自检' : '渲染管线自检'}
        </Button>
      </div>

      {selfTest ? (
        <div className="wp-selftest">
          <iframe src="/vendor/webwallgl/default-wallpaper/index.html" title="WebWallGL 默认壁纸自检" />
          <span className="field-hint">
            vendored <code>webwallgl</code> 自带默认壁纸（纯静态动画）。它在这里动 = 打包后 WebView 能加载
            vendor 资源并跑动画；这是场景渲染器的同一条资源链路。
          </span>
        </div>
      ) : null}

      {sceneSupport === 'failed' ? (
        <div className="wp-steam-warn">
          场景类暂不支持（需要完整引擎）：下面带「场景」标记的项目在这个 WebView 里装配不起来，已禁用；视频、网页、图片壁纸不受影响。
        </div>
      ) : null}

      {onlyWorkshop ? <div className="wp-steam-warn">{onlyWorkshop}</div> : null}

      {error ? (
        <div className="wp-empty">
          <b>{isDesktop() ? '扫描出错了' : '只在桌面端可用'}</b>
          <span>{error}</span>
          <span>扫的是本机 Steam 库，浏览器里没有这个权限；打包后的桌面端才能读。</span>
        </div>
      ) : null}

      {!error && !loading && scan && !scan.weFound ? (
        <div className="wp-empty">
          <b>没找到 Wallpaper Engine</b>
          <span>
            默认安装位置：<code>{'C:\\Program Files (x86)\\Steam\\steamapps\\common\\wallpaper_engine'}</code>
          </span>
          <span>如果装在别的 Steam 库，确认该库能被 Steam 的 libraryfolders.vdf 列出来，再点「重新扫描」。</span>
          {scan.workshopItems > 0 ? (
            <span>
              创意工坊里检测到 {scan.workshopItems} 个条目，但没有可解析的 project.json（可能是依赖/素材或内容未完整下载）。
            </span>
          ) : null}
          {scan.steamFound ? <span>已找到 Steam：{scan.steamPath || scan.libraries.join('、')}</span> : null}
        </div>
      ) : null}

      {!error && scan && scan.weFound && items.length === 0 && !loading ? (
        <div className="wp-empty">
          <b>Wallpaper Engine 装好了，但库里没有壁纸</b>
          <span>在 WE 里订阅或导入几张壁纸，再点「重新扫描」。</span>
        </div>
      ) : null}

      {items.length > 0 ? (
        <div className="wp-steam-grid">
          {items.map((it) => {
            const playable = isPlayable(it)
            const reason = sceneReason(it) || (it.type === 'application' ? '程序类壁纸不能当背景' : '')
            const sceneBlocked = it.type === 'scene' && sceneSupport === 'failed'
            const selected = cfg.kind === 'steam' && cfg.steam?.dir === it.dir
            const disabled = !playable || sceneBlocked
            return (
              <Button
                bare
                dataUi="steam-item"
                key={`${it.dir}|${it.file ?? ''}`}
                className={`wp-steam-item ${selected ? 'active' : ''} ${disabled ? 'disabled' : ''}`}
                onClick={() => apply(it)}
                disabled={disabled}
                title={reason || `${it.title}（${TYPE_LABEL[it.type]}）`}
              >
                <Thumb item={it} />
                <span className="wp-steam-meta">
                  <span className="wp-steam-title">{it.title || '未命名'}</span>
                  <span className="wp-steam-sub">
                    <span className={`wp-badge wp-badge-${it.type}`}>{TYPE_LABEL[it.type]}</span>
                    <span>{fmtSize(it.size)}</span>
                    {it.source === 'workshop' ? <span className="wp-badge">创意工坊</span> : null}
                  </span>
                  {sceneBlocked || (it.type === 'application' && reason) ? (
                    <span className="wp-steam-note">{reason}</span>
                  ) : it.type === 'scene' ? (
                    <span className="wp-steam-note muted">
                      {sceneSupport === 'ok' ? '场景渲染可用' : '场景（点击试用）'}
                    </span>
                  ) : null}
                </span>
              </Button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
