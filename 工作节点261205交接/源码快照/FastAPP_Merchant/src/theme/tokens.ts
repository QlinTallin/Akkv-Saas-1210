/**
 * 设计令牌 —— 商家端的颜色/间距/圆角，只有这一份。
 *
 * 为什么不用 NativeWind（tailwind）：它需要在 babel 里做转换、还会和 RN 版本
 * 绑着升级。这个 App 只有商家自己在用，样式一律用 StyleSheet 反而更稳：
 * 改颜色只改这里，不会出现"类名写了但没生效"这种查半天的问题。
 */
export const c = {
  bg: '#eef0f4',
  card: '#f7f8fb',
  cardDeep: '#eceff4',
  ink: '#1f2430',
  ink2: '#4a5162',
  muted: '#8b93a3',
  border: '#dfe3ea',
  primary: '#a94e66',
  primarySoft: 'rgba(169,78,102,0.10)',
  secondary: '#5b6e9c',
  secondarySoft: 'rgba(91,110,156,0.12)',
  danger: '#d1435b',
  dangerSoft: 'rgba(209,67,91,0.10)',
  success: '#2f8f6b',
  successSoft: 'rgba(47,143,107,0.12)',
  warning: '#b8791f',
  warningSoft: 'rgba(184,121,31,0.14)',
  white: '#ffffff',
} as const

export const s = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
} as const

export const r = {
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
  pill: 999,
} as const

/** 底栏、吸顶栏共用：不要半透明，安卓上会透出内容 */
export const bar = {
  backgroundColor: c.bg,
  borderTopWidth: 1,
  borderTopColor: c.border,
} as const
