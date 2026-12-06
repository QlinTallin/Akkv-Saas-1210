import { View } from '@tarojs/components'

/**
 * 待选图水印：每张缩略图上都完整露出「两小只摄影 · 待选」。
 *
 * 背景：待选图（preview）是未精修的原片，用户反馈选图页看不到水印。
 * 第一版把两张字铺成对角两行，结果每格只露出半截文字（左边缘一串「待选/两小只摄」），
 * 用户仍然会认为「没有水印」。现在改成按格子铺：
 * - 每张缩略图容器内各放一个本组件（variant="tile"），absolute inset-0 盖满整格；
 * - 2 行交错（第二行整体右移 + 同一 -30° 倾斜），字号 11px、opacity .16，每行都是一个完整文案；
 * - 父级 overflow-hidden + 圆角负责裁掉出格部分；pointer-events:none 保证不挡点击选中；
 * - variant="overlay" 用于页内大图预览：5 行 × 2 列密铺整屏，字号 13px、opacity .16。
 */
const WATERMARK_TEXT = '两小只摄影 · 待选'

const textStyle = {
  opacity: 0.16,
  color: '#ffffff',
  textShadow: '0 1px 2px rgba(0, 0, 0, 0.35)',
}

export interface SelectionWatermarkProps {
  /** 容器类（默认铺满父级） */
  className?: string
  text?: string
  /** tile=缩略图单格（默认）；overlay=全屏大图预览 */
  variant?: 'tile' | 'overlay'
}

export function SelectionWatermark({ className, text = WATERMARK_TEXT, variant = 'tile' }: SelectionWatermarkProps) {
  const wrapperClass = `pointer-events-none absolute inset-0 overflow-hidden ${className ?? ''}`

  if (variant === 'overlay') {
    // 大图预览：密铺整屏，保证任何裁剪位置都能看到文案
    return (
      <View className={wrapperClass} style={{ pointerEvents: 'none' }} aria-hidden>
        <View
          style={{
            position: 'absolute',
            left: '-30%',
            top: '-30%',
            width: '160%',
            height: '160%',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-around',
            transform: 'rotate(-30deg)',
          }}
        >
          {[0, 1, 2, 3, 4].map((row) => (
            <View key={row} style={{ display: 'flex', flexDirection: 'row', justifyContent: 'space-around' }}>
              {[0, 1].map((col) => (
                <View
                  key={col}
                  style={{
                    ...textStyle,
                    fontSize: '13px',
                    fontWeight: 500,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {text}
                </View>
              ))}
            </View>
          ))}
        </View>
      </View>
    )
  }

  return (
    <View className={wrapperClass} style={{ pointerEvents: 'none' }} aria-hidden>
      {[0, 1].map((row) => (
        <View
          key={row}
          style={{
            position: 'absolute',
            top: row === 0 ? '22%' : '68%',
            left: 0,
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            transform: 'rotate(-30deg)',
          }}
        >
          <View
            style={{
              ...textStyle,
              fontSize: '10px',
              lineHeight: '14px',
              fontWeight: 500,
              whiteSpace: 'nowrap',
            }}
          >
            {text}
          </View>
        </View>
      ))}
    </View>
  )
}
