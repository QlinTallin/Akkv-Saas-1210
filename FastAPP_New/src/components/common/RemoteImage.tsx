import { Image, View } from '@tarojs/components'
import type { ITouchEvent } from '@tarojs/components'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { absoluteUrl } from '@/lib/url'

/**
 * 带兜底的远程图片（缩略图专用）。
 *
 * 背景：后端返回的图片地址是内网 http（http://192.168.100.249:3000/uploads/...），
 * 待选图/试修图直接 <Image src={url}> 时出现过「白块、没有任何提示」的现场。
 * 这里统一做三件事：
 *   1. 用 absoluteUrl() 把地址补成完整地址（相对路径、协议相对、loopback 都兜住）；
 *   2. 容器必须由调用方给固定宽高，图片用 aspectFill 铺满 —— 不再出现 0 尺寸白块；
 *   3. 加载失败时显示占位块 +「重新加载」角标，并把原始地址打到 console，方便真机排查。
 *
 * 注意：className 必须带尺寸（如 `h-20 w-20` / `absolute inset-0` / `h-full w-full`），
 * 否则 Image 没有尺寸参考，等于没修。className 只落在最外层容器上，不要再传 `relative`，
 * 需要定位时传 `absolute inset-0` 之类即可，内部会自己建立 relative 覆盖层。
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
  // 失败的是哪一个地址：src 变了（比如重新拉数据）自动恢复，tryKey 用来强制重挂 Image
  const [failedSrc, setFailedSrc] = useState('')
  const [tryKey, setTryKey] = useState(0)
  const failed = Boolean(resolved) && failedSrc === resolved

  function retry(event?: ITouchEvent) {
    event?.stopPropagation()
    setFailedSrc('')
    setTryKey((key) => key + 1)
  }

  return (
    <View
      // 定位交给调用方（absolute inset-0 / h-full w-full…），这里只兜一个尺寸
      className={className ?? 'h-full w-full'}
      onClick={onClick}
      onLongPress={onLongPress}
    >
      {/* 独立 relative 层：保证 Image 的 absolute 铺满与失败占位都有定位参照 */}
      <View className="relative h-full w-full overflow-hidden">
        {resolved && !failed ? (
          <Image
            key={`${resolved}#${tryKey}`}
            className="absolute inset-0 h-full w-full"
            src={resolved}
            mode={mode}
            lazyLoad={lazyLoad}
            onError={(event) => {
              // 真机排查用：把原始地址与实际加载地址都打出来，别只留一个白块
              console.warn('[RemoteImage] 加载失败', {
                raw: src,
                resolved,
                errMsg: event?.detail?.errMsg,
              })
              setFailedSrc(resolved)
            }}
          />
        ) : (
          <View className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-border/30 px-1 text-center">
            <View className="i-mdi-image-off-outline text-[18px] text-muted-foreground" />
            <View className="text-[10px] leading-tight text-muted-foreground">
              {resolved ? fallbackText : '暂无图片'}
            </View>
            {resolved ? (
              <View
                className="rounded-full bg-primary/10 px-2 py-[2px] text-[10px] leading-tight text-primary"
                onClick={(event) => retry(event)}
              >
                重新加载
              </View>
            ) : null}
          </View>
        )}
        {children}
      </View>
    </View>
  )
}
