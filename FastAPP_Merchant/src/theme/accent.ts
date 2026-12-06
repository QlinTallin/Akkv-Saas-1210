/**
 * 强调色（accent）—— 四套可选主题色。
 *
 * 来源：桌面端旧配色。鼠尾草绿 #7F9A83、薰衣草紫 #8E8AA8、雾霾蓝 #7E94A8，
 * 加上商家端现在默认的樱绯 #A94E66。这里只放"强调色"三个 token：
 * 背景/文字/边框等中性色仍然在 tokens.ts 的 `c` 里，不随主题变。
 *
 * primaryInk 是"压在 primary 底色上的文字/图标颜色"。不是所有强调色都适合白字：
 * - 樱绯 #A94E66 对白色 ≈ 5.3:1（达标），用白字；
 * - 鼠尾草/薰衣草/雾霾蓝对白色只有 ≈ 3.0:1，白字读不清，改用深色 #1f2430
 *   （对比度 ≈ 4.7–5.1:1）。这就是需求里"白或深"的由来。
 */
export type AccentKey = 'cherry' | 'sage' | 'lavender' | 'mist'

export interface Accent {
  key: AccentKey
  /** 设置界面显示的名字 */
  name: string
  /** 一句话描述，给设置卡片用 */
  hint: string
  primary: string
  primarySoft: string
  primaryInk: string
}

export const ACCENTS: Record<AccentKey, Accent> = {
  cherry: {
    key: 'cherry',
    name: '樱绯',
    hint: '默认 · 偏暖的玫瑰色',
    primary: '#A94E66',
    primarySoft: 'rgba(169,78,102,0.10)',
    primaryInk: '#ffffff',
  },
  sage: {
    key: 'sage',
    name: '鼠尾草绿',
    hint: '桌面端旧配色 · 低饱和绿',
    primary: '#7F9A83',
    primarySoft: 'rgba(127,154,131,0.14)',
    primaryInk: '#1f2430',
  },
  lavender: {
    key: 'lavender',
    name: '薰衣草紫',
    hint: '桌面端旧配色 · 灰紫',
    primary: '#8E8AA8',
    primarySoft: 'rgba(142,138,168,0.14)',
    primaryInk: '#1f2430',
  },
  mist: {
    key: 'mist',
    name: '雾霾蓝',
    hint: '桌面端旧配色 · 灰蓝',
    primary: '#7E94A8',
    primarySoft: 'rgba(126,148,168,0.14)',
    primaryInk: '#1f2430',
  },
}

/** 设置页按这个顺序展示（默认色在最前） */
export const ACCENT_LIST: Accent[] = [ACCENTS.cherry, ACCENTS.sage, ACCENTS.lavender, ACCENTS.mist]

export const DEFAULT_ACCENT_KEY: AccentKey = 'cherry'

export function isAccentKey(value: unknown): value is AccentKey {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ACCENTS, value)
}

export function accentOf(key: AccentKey): Accent {
  return ACCENTS[key] ?? ACCENTS[DEFAULT_ACCENT_KEY]
}
