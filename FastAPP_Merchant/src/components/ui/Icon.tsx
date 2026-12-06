import { View } from 'react-native'
import { c } from '@/theme/tokens'

/**
 * 线性图标 —— 纯 RN 绘制（View + borderWidth / borderRadius / transform）。
 *
 * 为什么不用 @expo/vector-icons / 图片：
 * - 每多一个字体图标库就多一份字体加载与"图标显示成方块"的故障面；
 * - 纯 View 图标天然支持 `color` 运行时变色（borderColor / backgroundColor），
 *   主题色切换时图标跟着变，不需要重新打包资源。
 *
 * 约定：每个图标都画在 size × size 的盒子里，笔画粗细统一 strokeWidth；
 * 只使用传入的 color，禁止写死颜色。
 */
export type IconName =
  | 'workbench'
  | 'orders'
  | 'schedule'
  | 'photos'
  | 'me'
  | 'camera'
  | 'upload'
  | 'arrow'

interface Props {
  name: IconName
  size?: number
  color?: string
  strokeWidth?: number
}

export function Icon({ name, size = 22, color = c.ink2, strokeWidth = 1.6 }: Props) {
  const s = Math.max(1, strokeWidth)
  const line = (extra?: object) => ({
    backgroundColor: color,
    borderRadius: s,
    ...extra,
  })

  switch (name) {
    // 工作台：2×2 宫格
    case 'workbench': {
      const cell = size * 0.4
      return (
        <View
          style={{
            width: size,
            height: size,
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignContent: 'space-between',
          }}
        >
          {[0, 1, 2, 3].map((i) => (
            <View
              key={i}
              style={{
                width: cell,
                height: cell,
                borderWidth: s,
                borderColor: color,
                borderRadius: size * 0.1,
              }}
            />
          ))}
        </View>
      )
    }

    // 订单：三行清单
    case 'orders': {
      const dot = size * 0.16
      return (
        <View style={{ width: size, height: size, justifyContent: 'space-between', paddingVertical: size * 0.14 }}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: size * 0.13 }}>
              <View style={{ width: dot, height: dot, borderWidth: s, borderColor: color, borderRadius: size * 0.04 }} />
              <View style={line({ flex: 1, height: s })} />
            </View>
          ))}
        </View>
      )
    }

    // 排期：日历（两个挂环 + 表头 + 2×3 日期点）
    case 'schedule': {
      const bodyTop = size * 0.14
      const bodyH = size * 0.84
      const dot = size * 0.09
      return (
        <View style={{ width: size, height: size }}>
          <View style={line({ position: 'absolute', top: 0, left: size * 0.24, width: s, height: size * 0.2 })} />
          <View style={line({ position: 'absolute', top: 0, right: size * 0.24, width: s, height: size * 0.2 })} />
          <View
            style={{
              position: 'absolute',
              top: bodyTop,
              left: 0,
              width: size,
              height: bodyH,
              borderWidth: s,
              borderColor: color,
              borderRadius: size * 0.14,
              overflow: 'hidden',
            }}
          >
            <View style={{ height: size * 0.2, borderBottomWidth: s, borderBottomColor: color }} />
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <View
                key={i}
                style={{
                  position: 'absolute',
                  left: size * 0.16 + (i % 3) * size * 0.25,
                  top: size * 0.38 + Math.floor(i / 3) * size * 0.2,
                  width: dot,
                  height: dot,
                  borderRadius: dot / 2,
                  backgroundColor: color,
                }}
              />
            ))}
          </View>
        </View>
      )
    }

    // 客片：相册（相框 + 太阳 + 山）
    case 'photos': {
      return (
        <View
          style={{
            width: size,
            height: size,
            borderWidth: s,
            borderColor: color,
            borderRadius: size * 0.16,
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              position: 'absolute',
              left: size * 0.16,
              top: size * 0.14,
              width: size * 0.16,
              height: size * 0.16,
              borderRadius: size * 0.1,
              borderWidth: s,
              borderColor: color,
            }}
          />
          {/* 旋转 45° 的方框 = 一座山，超出相框的部分被 overflow 裁掉 */}
          <View
            style={{
              position: 'absolute',
              left: size * 0.34,
              top: size * 0.56,
              width: size * 0.5,
              height: size * 0.5,
              borderWidth: s,
              borderColor: color,
              transform: [{ rotate: '45deg' }],
            }}
          />
        </View>
      )
    }

    // 我的：人（头 + 肩）
    case 'me': {
      return (
        <View style={{ width: size, height: size, alignItems: 'center' }}>
          <View
            style={{
              width: size * 0.34,
              height: size * 0.34,
              borderRadius: size * 0.17,
              borderWidth: s,
              borderColor: color,
              marginTop: size * 0.08,
            }}
          />
          <View
            style={{
              width: size * 0.66,
              height: size * 0.36,
              marginTop: size * 0.07,
              borderWidth: s,
              borderBottomWidth: 0,
              borderColor: color,
              borderTopLeftRadius: size * 0.33,
              borderTopRightRadius: size * 0.33,
            }}
          />
        </View>
      )
    }

    // 相机：机身 + 取景凸起 + 镜头
    case 'camera': {
      return (
        <View style={{ width: size, height: size }}>
          <View
            style={{
              position: 'absolute',
              top: size * 0.08,
              left: size * 0.3,
              width: size * 0.4,
              height: size * 0.24,
              borderWidth: s,
              borderBottomWidth: 0,
              borderColor: color,
              borderTopLeftRadius: size * 0.08,
              borderTopRightRadius: size * 0.08,
            }}
          />
          <View
            style={{
              position: 'absolute',
              top: size * 0.26,
              left: 0,
              width: size,
              height: size * 0.68,
              borderWidth: s,
              borderColor: color,
              borderRadius: size * 0.16,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <View
              style={{
                width: size * 0.3,
                height: size * 0.3,
                borderRadius: size * 0.15,
                borderWidth: s,
                borderColor: color,
              }}
            />
          </View>
        </View>
      )
    }

    // 上传：向上的箭头 + 托盘
    case 'upload': {
      return (
        <View style={{ width: size, height: size }}>
          <View style={line({ position: 'absolute', top: size * 0.12, left: size * 0.5 - s / 2, width: s, height: size * 0.34 })} />
          <View
            style={line({
              position: 'absolute',
              top: size * 0.12,
              left: size * 0.36,
              width: size * 0.2,
              height: s,
              transform: [{ rotate: '-45deg' }],
            })}
          />
          <View
            style={line({
              position: 'absolute',
              top: size * 0.12,
              left: size * 0.54,
              width: size * 0.2,
              height: s,
              transform: [{ rotate: '45deg' }],
            })}
          />
          <View
            style={{
              position: 'absolute',
              left: 0,
              bottom: 0,
              width: size,
              height: size * 0.3,
              borderLeftWidth: s,
              borderRightWidth: s,
              borderBottomWidth: s,
              borderColor: color,
              borderBottomLeftRadius: size * 0.14,
              borderBottomRightRadius: size * 0.14,
            }}
          />
        </View>
      )
    }

    // 箭头：横向 + 箭头（做 chevron / 进入用）
    case 'arrow': {
      const head = size * 0.3
      return (
        <View style={{ width: size, height: size, justifyContent: 'center' }}>
          <View style={line({ width: size * 0.66, height: s, marginLeft: size * 0.1 })} />
          <View
            style={{
              position: 'absolute',
              right: size * 0.14,
              width: head,
              height: head,
              borderTopWidth: s,
              borderRightWidth: s,
              borderColor: color,
              transform: [{ rotate: '45deg' }],
            }}
          />
        </View>
      )
    }

    default:
      return null
  }
}
