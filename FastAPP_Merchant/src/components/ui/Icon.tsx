import { View } from 'react-native'
import { c } from '@/theme/tokens'

/**
 * 线性图标 —— 纯 RN 绘制（View + borderWidth / borderRadius / transform）。
 *
 * 为什么不用 @expo/vector-icons / lucide-react-native：
 * - 原版用的是 lucide-react-native，但本项目 package.json 里没有它，
 *   它依赖的 react-native-svg 也没有安装；本次改造的硬约束是「不新增依赖」，
 *   所以用纯 View 图标做等价实现（同样的名字、同样的点击尺寸、同样的变色能力）。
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
  | 'megaphone'
  | 'wrench'
  | 'chevron-right'
  | 'chevron-left'
  | 'chevron-down'
  | 'plus'
  | 'check'
  | 'check-circle'
  | 'alert-circle'
  | 'rotate-ccw'
  | 'trash'
  | 'clock'
  | 'hard-drive'
  | 'key'
  | 'log-out'
  | 'mail'
  | 'monitor'
  | 'moon'
  | 'sun'
  | 'settings'
  | 'link'
  | 'message'
  | 'credit-card'
  | 'package'
  | 'external'
  | 'close'
  | 'play'
  | 'star'
  | 'ticket'
  | 'map-pin'
  | 'dollar'
  | 'sparkles'

interface Props {
  name: IconName
  size?: number
  color?: string
  strokeWidth?: number
}

export function Icon({ name, size = 22, color = c.ink2, strokeWidth = 1.6 }: Props) {
  const w = Math.max(1, strokeWidth)
  const line = (extra?: object) => ({
    backgroundColor: color,
    borderRadius: w,
    ...extra,
  })
  const circle = (d: number, extra?: object) => ({
    width: d,
    height: d,
    borderRadius: d / 2,
    borderWidth: w,
    borderColor: color,
    ...extra,
  })
  /** 四个方向都旋转过的 V 形箭头 */
  const chevron = (deg: string, box = size) => (
    <View
      style={{
        width: box * 0.36,
        height: box * 0.36,
        borderTopWidth: w,
        borderRightWidth: w,
        borderColor: color,
        transform: [{ rotate: deg }],
      }}
    />
  )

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
              style={{ width: cell, height: cell, borderWidth: w, borderColor: color, borderRadius: size * 0.1 }}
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
              <View style={{ width: dot, height: dot, borderWidth: w, borderColor: color, borderRadius: size * 0.04 }} />
              <View style={line({ flex: 1, height: w })} />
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
          <View style={line({ position: 'absolute', top: 0, left: size * 0.24, width: w, height: size * 0.2 })} />
          <View style={line({ position: 'absolute', top: 0, right: size * 0.24, width: w, height: size * 0.2 })} />
          <View
            style={{
              position: 'absolute',
              top: bodyTop,
              left: 0,
              width: size,
              height: bodyH,
              borderWidth: w,
              borderColor: color,
              borderRadius: size * 0.14,
              overflow: 'hidden',
            }}
          >
            <View style={{ height: size * 0.2, borderBottomWidth: w, borderBottomColor: color }} />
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
            borderWidth: w,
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
              borderWidth: w,
              borderColor: color,
            }}
          />
          <View
            style={{
              position: 'absolute',
              left: size * 0.34,
              top: size * 0.56,
              width: size * 0.5,
              height: size * 0.5,
              borderWidth: w,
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
              borderWidth: w,
              borderColor: color,
              marginTop: size * 0.08,
            }}
          />
          <View
            style={{
              width: size * 0.66,
              height: size * 0.36,
              marginTop: size * 0.07,
              borderWidth: w,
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
              borderWidth: w,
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
              borderWidth: w,
              borderColor: color,
              borderRadius: size * 0.16,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <View style={circle(size * 0.3)} />
          </View>
        </View>
      )
    }

    // 上传：向上的箭头 + 托盘
    case 'upload': {
      return (
        <View style={{ width: size, height: size }}>
          <View
            style={line({ position: 'absolute', top: size * 0.12, left: size * 0.5 - w / 2, width: w, height: size * 0.34 })}
          />
          <View
            style={line({
              position: 'absolute',
              top: size * 0.12,
              left: size * 0.36,
              width: size * 0.2,
              height: w,
              transform: [{ rotate: '-45deg' }],
            })}
          />
          <View
            style={line({
              position: 'absolute',
              top: size * 0.12,
              left: size * 0.54,
              width: size * 0.2,
              height: w,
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
              borderLeftWidth: w,
              borderRightWidth: w,
              borderBottomWidth: w,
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
          <View style={line({ width: size * 0.66, height: w, marginLeft: size * 0.1 })} />
          <View
            style={{
              position: 'absolute',
              right: size * 0.14,
              width: head,
              height: head,
              borderTopWidth: w,
              borderRightWidth: w,
              borderColor: color,
              transform: [{ rotate: '45deg' }],
            }}
          />
        </View>
      )
    }

    // 营销：喇叭（梯形喇叭口 + 三条声波）
    case 'megaphone': {
      return (
        <View style={{ width: size, height: size }}>
          <View
            style={{
              position: 'absolute',
              top: size * 0.3,
              left: size * 0.08,
              width: size * 0.3,
              height: size * 0.4,
              borderWidth: w,
              borderColor: color,
              borderRadius: size * 0.06,
            }}
          />
          <View
            style={{
              position: 'absolute',
              top: size * 0.2,
              left: size * 0.42,
              width: size * 0.18,
              height: size * 0.6,
              borderWidth: w,
              borderColor: color,
              borderTopRightRadius: size * 0.1,
              borderBottomRightRadius: size * 0.1,
            }}
          />
          {[0.22, 0.45, 0.68].map((y) => (
            <View
              key={y}
              style={line({
                position: 'absolute',
                right: size * 0.02,
                top: size * y,
                width: size * 0.22,
                height: w,
              })}
            />
          ))}
        </View>
      )
    }

    // 工作台：扳手（斜杆 + 两端开口）
    case 'wrench': {
      return (
        <View style={{ width: size, height: size }}>
          <View
            style={line({
              position: 'absolute',
              top: size * 0.46,
              left: size * 0.1,
              width: size * 0.78,
              height: w * 1.6,
              transform: [{ rotate: '-45deg' }],
            })}
          />
          <View
            style={{
              position: 'absolute',
              top: size * 0.04,
              right: size * 0.04,
              width: size * 0.3,
              height: size * 0.3,
              borderRadius: size * 0.15,
              borderWidth: w,
              borderColor: color,
            }}
          />
          <View
            style={{
              position: 'absolute',
              bottom: size * 0.04,
              left: size * 0.04,
              width: size * 0.24,
              height: size * 0.24,
              borderRadius: size * 0.12,
              borderWidth: w,
              borderColor: color,
            }}
          />
        </View>
      )
    }

    case 'chevron-right':
      return <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>{chevron('45deg')}</View>
    case 'chevron-left':
      return <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>{chevron('-135deg')}</View>
    case 'chevron-down':
      return <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>{chevron('135deg')}</View>

    // 加号
    case 'plus': {
      return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          <View style={line({ position: 'absolute', width: size * 0.62, height: w })} />
          <View style={line({ position: 'absolute', width: w, height: size * 0.62 })} />
        </View>
      )
    }

    // 关闭：两条交叉线
    case 'close': {
      return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          <View style={line({ position: 'absolute', width: size * 0.62, height: w, transform: [{ rotate: '45deg' }] })} />
          <View style={line({ position: 'absolute', width: size * 0.62, height: w, transform: [{ rotate: '-45deg' }] })} />
        </View>
      )
    }

    // 勾
    case 'check': {
      return (
        <View style={{ width: size, height: size }}>
          <View
            style={line({
              position: 'absolute',
              left: size * 0.14,
              top: size * 0.52,
              width: size * 0.3,
              height: w * 1.4,
              transform: [{ rotate: '45deg' }],
            })}
          />
          <View
            style={line({
              position: 'absolute',
              left: size * 0.3,
              top: size * 0.62,
              width: size * 0.56,
              height: w * 1.4,
              transform: [{ rotate: '-45deg' }],
            })}
          />
        </View>
      )
    }

    // 圆圈勾
    case 'check-circle': {
      return (
        <View style={{ width: size, height: size }}>
          <View style={circle(size, { position: 'absolute' })} />
          <View
            style={line({
              position: 'absolute',
              left: size * 0.24,
              top: size * 0.5,
              width: size * 0.24,
              height: w * 1.4,
              transform: [{ rotate: '45deg' }],
            })}
          />
          <View
            style={line({
              position: 'absolute',
              left: size * 0.38,
              top: size * 0.58,
              width: size * 0.4,
              height: w * 1.4,
              transform: [{ rotate: '-45deg' }],
            })}
          />
        </View>
      )
    }

    // 圆圈感叹号
    case 'alert-circle': {
      return (
        <View style={{ width: size, height: size }}>
          <View style={circle(size, { position: 'absolute' })} />
          <View style={line({ position: 'absolute', left: size * 0.46, top: size * 0.22, width: w, height: size * 0.32 })} />
          <View
            style={{
              position: 'absolute',
              left: size * 0.46 - w / 2,
              top: size * 0.66,
              width: w,
              height: w,
              borderRadius: w / 2,
              backgroundColor: color,
            }}
          />
        </View>
      )
    }

    // 旋转回退
    case 'rotate-ccw': {
      return (
        <View style={{ width: size, height: size }}>
          <View
            style={{
              position: 'absolute',
              top: size * 0.1,
              left: size * 0.1,
              width: size * 0.8,
              height: size * 0.8,
              borderRadius: size * 0.4,
              borderWidth: w,
              borderColor: color,
              borderRightColor: 'transparent',
              borderTopColor: 'transparent',
              transform: [{ rotate: '-45deg' }],
            }}
          />
          <View
            style={{
              position: 'absolute',
              top: size * 0.12,
              left: size * 0.06,
              width: size * 0.24,
              height: size * 0.24,
              borderLeftWidth: w,
              borderTopWidth: w,
              borderColor: color,
              transform: [{ rotate: '45deg' }],
            }}
          />
        </View>
      )
    }

    // 垃圾桶
    case 'trash': {
      return (
        <View style={{ width: size, height: size }}>
          <View style={line({ position: 'absolute', top: size * 0.22, left: size * 0.06, width: size * 0.88, height: w })} />
          <View
            style={{
              position: 'absolute',
              top: size * 0.1,
              left: size * 0.32,
              width: size * 0.36,
              height: size * 0.14,
              borderWidth: w,
              borderBottomWidth: 0,
              borderColor: color,
              borderTopLeftRadius: size * 0.06,
              borderTopRightRadius: size * 0.06,
            }}
          />
          <View
            style={{
              position: 'absolute',
              top: size * 0.22,
              left: size * 0.18,
              width: size * 0.64,
              height: size * 0.68,
              borderWidth: w,
              borderTopWidth: 0,
              borderColor: color,
              borderBottomLeftRadius: size * 0.12,
              borderBottomRightRadius: size * 0.12,
            }}
          />
        </View>
      )
    }

    // 时钟
    case 'clock': {
      return (
        <View style={{ width: size, height: size }}>
          <View style={circle(size, { position: 'absolute' })} />
          <View style={line({ position: 'absolute', left: size * 0.46, top: size * 0.24, width: w, height: size * 0.28 })} />
          <View style={line({ position: 'absolute', left: size * 0.46, top: size * 0.48, width: size * 0.22, height: w })} />
        </View>
      )
    }

    // 硬盘
    case 'hard-drive': {
      return (
        <View style={{ width: size, height: size }}>
          <View
            style={{
              position: 'absolute',
              top: size * 0.2,
              left: size * 0.04,
              width: size * 0.92,
              height: size * 0.6,
              borderWidth: w,
              borderColor: color,
              borderRadius: size * 0.12,
            }}
          />
          <View style={line({ position: 'absolute', top: size * 0.56, left: size * 0.04, width: size * 0.92, height: w })} />
          <View
            style={{
              position: 'absolute',
              top: size * 0.66,
              right: size * 0.16,
              width: size * 0.1,
              height: size * 0.1,
              borderRadius: size * 0.05,
              backgroundColor: color,
            }}
          />
        </View>
      )
    }

    // 钥匙
    case 'key': {
      return (
        <View style={{ width: size, height: size }}>
          <View style={circle(size * 0.42, { position: 'absolute', left: 0, top: size * 0.08 })} />
          <View
            style={line({
              position: 'absolute',
              left: size * 0.34,
              top: size * 0.5,
              width: size * 0.6,
              height: w,
              transform: [{ rotate: '45deg' }],
            })}
          />
          <View
            style={line({
              position: 'absolute',
              right: size * 0.02,
              bottom: size * 0.06,
              width: size * 0.16,
              height: w,
              transform: [{ rotate: '45deg' }],
            })}
          />
        </View>
      )
    }

    // 退出：门 + 向右箭头
    case 'log-out': {
      return (
        <View style={{ width: size, height: size }}>
          <View
            style={{
              position: 'absolute',
              top: size * 0.1,
              left: size * 0.04,
              width: size * 0.5,
              height: size * 0.8,
              borderWidth: w,
              borderColor: color,
              borderRightWidth: 0,
              borderTopLeftRadius: size * 0.1,
              borderBottomLeftRadius: size * 0.1,
            }}
          />
          <View style={line({ position: 'absolute', top: size * 0.48, left: size * 0.38, width: size * 0.52, height: w })} />
          <View
            style={{
              position: 'absolute',
              top: size * 0.36,
              right: size * 0.06,
              width: size * 0.22,
              height: size * 0.22,
              borderTopWidth: w,
              borderRightWidth: w,
              borderColor: color,
              transform: [{ rotate: '45deg' }],
            }}
          />
        </View>
      )
    }

    // 信封
    case 'mail': {
      return (
        <View
          style={{
            width: size,
            height: size,
            borderWidth: w,
            borderColor: color,
            borderRadius: size * 0.12,
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              position: 'absolute',
              left: size * 0.18,
              top: size * 0.3,
              width: size * 0.46,
              height: size * 0.46,
              borderLeftWidth: w,
              borderBottomWidth: w,
              borderColor: color,
              transform: [{ rotate: '-45deg' }],
            }}
          />
        </View>
      )
    }

    // 显示器
    case 'monitor': {
      return (
        <View style={{ width: size, height: size }}>
          <View
            style={{
              position: 'absolute',
              top: size * 0.12,
              left: 0,
              width: size,
              height: size * 0.56,
              borderWidth: w,
              borderColor: color,
              borderRadius: size * 0.1,
            }}
          />
          <View style={line({ position: 'absolute', top: size * 0.68, left: size * 0.46, width: w, height: size * 0.16 })} />
          <View style={line({ position: 'absolute', top: size * 0.84, left: size * 0.24, width: size * 0.52, height: w })} />
        </View>
      )
    }

    // 月亮（用两个交错的圆表达月牙）
    case 'moon': {
      return (
        <View style={{ width: size, height: size }}>
          <View style={circle(size * 0.78, { position: 'absolute', left: size * 0.1, top: size * 0.1 })} />
          <View
            style={{
              position: 'absolute',
              left: size * 0.3,
              top: size * 0.04,
              width: size * 0.5,
              height: size * 0.5,
              borderRadius: size * 0.25,
              backgroundColor: c.card,
            }}
          />
        </View>
      )
    }

    // 太阳
    case 'sun': {
      return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          <View style={circle(size * 0.44)} />
          {[0, 45, 90, 135].map((deg) => (
            <View
              key={deg}
              style={line({
                position: 'absolute',
                width: size * 0.92,
                height: w,
                transform: [{ rotate: `${deg}deg` }],
                opacity: 1,
              })}
            >
              <View style={{ flex: 1 }} />
            </View>
          ))}
        </View>
      )
    }

    // 齿轮（简化为圆环 + 四向齿）
    case 'settings': {
      return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          <View style={circle(size * 0.56)} />
          <View style={circle(size * 0.2, { position: 'absolute' })} />
          {[0, 45, 90, 135].map((deg) => (
            <View
              key={deg}
              style={line({
                position: 'absolute',
                width: size * 0.98,
                height: w,
                transform: [{ rotate: `${deg}deg` }],
              })}
            >
              <View style={{ flex: 1 }} />
              <View style={{ flex: 1 }} />
            </View>
          ))}
        </View>
      )
    }

    // 链接：两个斜放的环
    case 'link': {
      return (
        <View style={{ width: size, height: size }}>
          <View
            style={{
              position: 'absolute',
              top: size * 0.2,
              left: size * 0.02,
              width: size * 0.44,
              height: size * 0.28,
              borderWidth: w,
              borderColor: color,
              borderRadius: size * 0.14,
              transform: [{ rotate: '-40deg' }],
            }}
          />
          <View
            style={{
              position: 'absolute',
              bottom: size * 0.2,
              right: size * 0.02,
              width: size * 0.44,
              height: size * 0.28,
              borderWidth: w,
              borderColor: color,
              borderRadius: size * 0.14,
              transform: [{ rotate: '-40deg' }],
            }}
          />
        </View>
      )
    }

    // 对话框
    case 'message': {
      return (
        <View style={{ width: size, height: size }}>
          <View
            style={{
              position: 'absolute',
              top: size * 0.14,
              left: 0,
              width: size,
              height: size * 0.62,
              borderWidth: w,
              borderColor: color,
              borderRadius: size * 0.16,
            }}
          />
          <View
            style={{
              position: 'absolute',
              bottom: size * 0.1,
              left: size * 0.24,
              width: size * 0.22,
              height: size * 0.22,
              borderLeftWidth: w,
              borderBottomWidth: w,
              borderColor: color,
              transform: [{ rotate: '-45deg' }],
            }}
          />
        </View>
      )
    }

    // 银行卡
    case 'credit-card': {
      return (
        <View style={{ width: size, height: size, justifyContent: 'center' }}>
          <View
            style={{
              height: size * 0.64,
              width: size,
              borderWidth: w,
              borderColor: color,
              borderRadius: size * 0.12,
              overflow: 'hidden',
            }}
          >
            <View style={{ marginTop: size * 0.14, height: w, backgroundColor: color }} />
          </View>
        </View>
      )
    }

    // 包裹
    case 'package': {
      return (
        <View style={{ width: size, height: size }}>
          <View
            style={{
              position: 'absolute',
              top: size * 0.16,
              left: size * 0.06,
              width: size * 0.88,
              height: size * 0.7,
              borderWidth: w,
              borderColor: color,
              borderRadius: size * 0.1,
            }}
          />
          <View style={line({ position: 'absolute', top: size * 0.16, left: size * 0.46, width: w, height: size * 0.3 })} />
          <View style={line({ position: 'absolute', top: size * 0.16, left: size * 0.2, width: size * 0.6, height: w })} />
        </View>
      )
    }

    // 外链
    case 'external': {
      return (
        <View style={{ width: size, height: size }}>
          <View
            style={{
              position: 'absolute',
              bottom: 0,
              left: 0,
              width: size * 0.68,
              height: size * 0.68,
              borderWidth: w,
              borderColor: color,
              borderTopRightRadius: size * 0.1,
              borderTopWidth: 0,
              borderLeftWidth: 0,
            }}
          />
          <View
            style={line({
              position: 'absolute',
              top: size * 0.28,
              left: size * 0.34,
              width: size * 0.5,
              height: w,
              transform: [{ rotate: '-45deg' }],
            })}
          />
          <View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              width: size * 0.34,
              height: size * 0.34,
              borderTopWidth: w,
              borderRightWidth: w,
              borderColor: color,
            }}
          />
        </View>
      )
    }

    // 播放三角
    case 'play': {
      return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              width: 0,
              height: 0,
              borderTopWidth: size * 0.26,
              borderBottomWidth: size * 0.26,
              borderLeftWidth: size * 0.44,
              borderTopColor: 'transparent',
              borderBottomColor: 'transparent',
              borderLeftColor: color,
              marginLeft: size * 0.08,
            }}
          />
        </View>
      )
    }

    // 星标
    case 'star': {
      return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          <View style={line({ position: 'absolute', width: size * 0.84, height: w })} />
          <View style={line({ position: 'absolute', width: size * 0.84, height: w, transform: [{ rotate: '60deg' }] })} />
          <View style={line({ position: 'absolute', width: size * 0.84, height: w, transform: [{ rotate: '-60deg' }] })} />
        </View>
      )
    }

    // 票券
    case 'ticket': {
      return (
        <View style={{ width: size, height: size, justifyContent: 'center' }}>
          <View
            style={{
              width: size,
              height: size * 0.56,
              borderWidth: w,
              borderColor: color,
              borderRadius: size * 0.1,
            }}
          />
          <View
            style={{
              position: 'absolute',
              left: size * 0.5 - w / 2,
              top: size * 0.4,
              width: w,
              height: size * 0.2,
              backgroundColor: color,
            }}
          />
        </View>
      )
    }

    // 地图定位
    case 'map-pin': {
      return (
        <View style={{ width: size, height: size, alignItems: 'center' }}>
          <View
            style={{
              marginTop: size * 0.04,
              width: size * 0.6,
              height: size * 0.6,
              borderRadius: size * 0.3,
              borderWidth: w,
              borderColor: color,
            }}
          />
          <View
            style={{
              marginTop: -size * 0.1,
              width: size * 0.4,
              height: size * 0.36,
              borderLeftWidth: w,
              borderBottomWidth: w,
              borderColor: color,
              transform: [{ rotate: '-45deg' }],
            }}
          />
        </View>
      )
    }

    // 美元
    case 'dollar': {
      return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          <View style={circle(size * 0.9)} />
          <View style={line({ position: 'absolute', width: size * 0.5, height: w, transform: [{ rotate: '90deg' }] })} />
          <View style={line({ position: 'absolute', width: size * 0.5, height: w, transform: [{ rotate: '90deg' }], marginTop: -size * 0.2 })} />
        </View>
      )
    }

    // 闪光（精选）
    case 'sparkles': {
      return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          <View style={line({ position: 'absolute', width: size * 0.9, height: w })} />
          <View style={line({ position: 'absolute', width: w, height: size * 0.9 })} />
          <View
            style={line({
              position: 'absolute',
              width: size * 0.5,
              height: w,
              transform: [{ rotate: '45deg' }],
              marginTop: -size * 0.28,
              marginLeft: size * 0.24,
            })}
          />
        </View>
      )
    }

    default:
      return null
  }
}
