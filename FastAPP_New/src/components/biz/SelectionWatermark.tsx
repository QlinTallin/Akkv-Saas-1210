import { View } from '@tarojs/components'

/**
 * 待选图满屏水印：对角重复的半透明「两小只摄影 · 待选」。
 *
 * 背景：待选图（preview）是未精修的原片，用户反馈选图页看不到水印。
 * 这里用绝对定位的 view 盖在缩略图上，pointer-events:none 保证不挡点击选中。
 * 尺寸按缩略图（约 1/3 屏宽）写：两行交错、整体 -30°，行距 80px，透明度 .18。
 */
const WATERMARK_TEXT = '两小只摄影 · 待选'

export interface SelectionWatermarkProps {
  /** 容器类（默认铺满父级） */
  className?: string
  text?: string
}

export function SelectionWatermark({ className, text = WATERMARK_TEXT }: SelectionWatermarkProps) {
  // 每行放两段（旋转后仍能铺满缩略图；父级 overflow-hidden 负责裁掉多余部分）
  const line = [0, 1]
  return (
    <View
      className={`pointer-events-none absolute inset-0 overflow-hidden ${className ?? ''}`}
      style={{ pointerEvents: 'none' }}
      aria-hidden
    >
      {line.map((row) => (
        <View
          key={row}
          className="absolute flex flex-row"
          style={{
            top: row === 0 ? '-10px' : '70px',
            left: row === 0 ? '-55%' : '-25%',
            width: '210%',
            transform: 'rotate(-30deg)',
          }}
        >
          {line.map((segment) => (
            <View
              key={segment}
              className="whitespace-nowrap text-[10px] font-medium text-white"
              style={{
                marginRight: '26px',
                opacity: 0.18,
                textShadow: '0 1px 2px rgba(0, 0, 0, 0.35)',
              }}
            >
              {text}
            </View>
          ))}
        </View>
      ))}
    </View>
  )
}
