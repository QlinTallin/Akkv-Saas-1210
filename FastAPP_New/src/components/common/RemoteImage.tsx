import { Image, View } from '@tarojs/components'
import type { ITouchEvent } from '@tarojs/components'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { absoluteUrl } from '@/lib/url'
import { getCachedImageTempPath, isHttpUrl, loadHttpImageTempPath } from '@/lib/image'

/**
 * 带兜底的远程图片（缩略图 / 页面内大图共用）。
 *
 * 背景与三件事：
 *   1. 后端返回的图片地址是内网 http（http://192.168.100.249:3000/uploads/...）。
 *      `absoluteUrl()` 只负责把相对路径/协议相对地址补全，绝对地址原样保留。
 *   2. 微信新基础库禁止 <Image> 直接加载 http 图片（即使勾了"不校验合法域名"）：
 *      errMsg: 图片链接 http://… 不再支持 HTTP，请升级 HTTPS。
 *      所以小程序端 http 图片先 `Taro.downloadFile` 下成 tempFilePath，再让 Image 用
 *      本地临时文件渲染（downloadFile 走 request 网络层，勾了"不校验"就放行）；
 *      下载失败才降级为直接 <Image src={http}>，最后才是占位块 +「重新加载」。
 *   3. 容器必须由调用方给固定宽高，图片 aspectFill 铺满，避免 0 尺寸白块。
 *
 * 注意：className 必须带尺寸（如 `h-20 w-20` / `absolute inset-0` / `h-full w-full`），
 * 否则 Image 没有尺寸参考。需要定位时传 `absolute inset-0` 之类即可，内部会自己建
 * 立 relative 覆盖层，不要再传 `relative`（会和内部层重复）。
 */
export interface RemoteImageProps {
  /** 后端原始地址：绝对 URL / 相对路径都可以 */
  src?: string | null
  /** 最外层容器尺寸（可含 absolute/inset 定位）。默认 h-full w-full */
  className?: string
  mode?: 'aspectFill' | 'aspectFit' | 'scaleToFill' | 'widthFix'
  lazyLoad?: boolean
  /** 加载失败时占位块里的说明文字 */
  fallbackText?: string
  /** 覆盖层（水印、选中遮罩、序号…），渲染在图片之上 */
  children?: ReactNode
  onClick?: (event: ITouchEvent) => void
  onLongPress?: () => void
}

const IS_WEAPP = process.env.TARO_ENV === 'weapp'

export function RemoteImage({
  src,
  className,
  mode = 'aspectFill',
  lazyLoad = false,
  fallbackText = '缩略图加载失败',
  children,
  onClick,
  onLongPress,
}: RemoteImageProps) {
  const resolved = absoluteUrl(src)
  // 小程序 + http：需要先 downloadFile 换本地临时文件
  const needBridge = IS_WEAPP && isHttpUrl(resolved)
  const [tempPath, setTempPath] = useState('')
  // 下载失败后降级：直接让 <Image> 试 http 地址（可能被基础库拦，由 onError 兜底）
  const [bridgeFailed, setBridgeFailed] = useState(false)
  // 失败的是哪一个地址：src 变了（比如重新拉数据）自动恢复，tryKey 用来强制重挂 Image
  const [failedSrc, setFailedSrc] = useState('')
  const [tryKey, setTryKey] = useState(0)

  useEffect(() => {
    setTempPath('')
    setBridgeFailed(false)
    if (!needBridge || !resolved) return

    const cached = getCachedImageTempPath(resolved)
    if (cached) {
      setTempPath(cached)
      console.info('[RemoteImage] Image 使用缓存的本地临时文件', {
        raw: src,
        resolved,
        tempFilePath: cached,
      })
      return
    }

    let alive = true
    loadHttpImageTempPath(resolved)
      .then((tempFilePath) => {
        if (!alive) return
        setTempPath(tempFilePath)
        // 真机验收日志：resolved 是完整绝对地址，Image 真正渲染的是 tempFilePath
        console.info('[RemoteImage] http 图已转为本地临时文件，Image 使用 tempFilePath', {
          raw: src,
          resolved,
          tempFilePath,
        })
      })
      .catch((error: unknown) => {
        if (!alive) return
        setBridgeFailed(true)
        console.warn('[RemoteImage] http 图下载失败，回退直接 Image 加载', {
          raw: src,
          resolved,
          error: error instanceof Error ? error.message : String(error),
        })
      })

    return () => {
      alive = false
    }
  }, [needBridge, resolved, src])

  const displaySrc = needBridge ? tempPath || (bridgeFailed ? resolved : '') : resolved
  const bridgeLoading = Boolean(needBridge && resolved && !tempPath && !bridgeFailed)
  const failed = Boolean(resolved) && Boolean(displaySrc) && failedSrc === displaySrc

  function retry(event?: ITouchEvent) {
    event?.stopPropagation()
    setFailedSrc('')
    setBridgeFailed(false)
    setTempPath('')
    setTryKey((key) => key + 1)
  }

  function handleError(errMsg?: string) {
    // 真机排查用：原始地址、补齐后的地址、实际渲染地址都打出来，别只留一个白块
    console.warn('[RemoteImage] 加载失败', {
      raw: src,
      resolved,
      displaySrc,
      errMsg,
    })
    if (needBridge && tempPath) {
      // 临时文件也读不出来：降级为直接 http 地址再试一次
      setTempPath('')
      setBridgeFailed(true)
      return
    }
    if (displaySrc) setFailedSrc(displaySrc)
  }

  return (
    <View className={className ?? 'h-full w-full'} onClick={onClick} onLongPress={onLongPress}>
      {/* 独立 relative 层：保证 Image 的 absolute 铺满与失败占位都有定位参照 */}
      <View className="relative h-full w-full overflow-hidden">
        {resolved && !failed && displaySrc ? (
          <Image
            key={`${displaySrc}#${tryKey}`}
            className="absolute inset-0 h-full w-full"
            src={displaySrc}
            mode={mode}
            lazyLoad={lazyLoad}
            onError={(event) => handleError(event?.detail?.errMsg)}
          />
        ) : null}

        {/* 小程序端 http 图正在下载为临时文件：先给骨架，避免直接触发基础库的 http 拦截 */}
        {bridgeLoading ? (
          <View className="absolute inset-0 flex items-center justify-center bg-border/30">
            <View className="i-mdi-loading animate-spin text-[16px] text-muted-foreground" />
          </View>
        ) : null}

        {!resolved ? (
          <View className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-border/30 px-1 text-center">
            <View className="i-mdi-image-off-outline text-[18px] text-muted-foreground" />
            <View className="text-[10px] leading-tight text-muted-foreground">暂无图片</View>
          </View>
        ) : null}

        {failed || (resolved && !displaySrc && !bridgeLoading) ? (
          <View className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-border/30 px-1 text-center">
            <View className="i-mdi-image-off-outline text-[18px] text-muted-foreground" />
            <View className="text-[10px] leading-tight text-muted-foreground">{fallbackText}</View>
            <View
              className="rounded-full bg-primary/10 px-2 py-[2px] text-[10px] leading-tight text-primary"
              onClick={(event) => retry(event)}
            >
              重新加载
            </View>
          </View>
        ) : null}

        {children}
      </View>
    </View>
  )
}
