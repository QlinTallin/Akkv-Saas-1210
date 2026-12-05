import { Text, View } from '@tarojs/components'
import { formatMoney } from '@/shared/format'

export interface PriceProps {
  /** 金额（分） */
  cents: number
  size?: 'sm' | 'md' | 'lg'
  tone?: 'primary' | 'default' | 'muted'
  /** 划线原价（分） */
  original?: number
  suffix?: string
  className?: string
}

const SIZE = {
  sm: { symbol: 'text-[12px]', amount: 'text-[15px]', suffix: 'text-[12px]' },
  md: { symbol: 'text-[15px]', amount: 'text-[20px]', suffix: 'text-[12px]' },
  lg: { symbol: 'text-[15px]', amount: 'text-[26px]', suffix: 'text-[12px]' },
} as const

const TONE = {
  primary: 'text-primary',
  default: 'text-foreground',
  muted: 'text-muted-foreground',
} as const

/** 金额展示：后端全是分，这里只负责好看的千分位 */
export function Price({ cents, size = 'md', tone = 'primary', original, suffix, className = '' }: PriceProps) {
  const s = SIZE[size]
  const text = formatMoney(cents).replace('¥', '')
  return (
    <View className={`flex items-baseline gap-1 ${className}`}>
      <Text className={`${s.symbol} font-medium ${TONE[tone]}`}>¥</Text>
      <Text className={`${s.amount} font-semibold leading-none ${TONE[tone]}`}>{text}</Text>
      {suffix ? <Text className={`${s.suffix} text-muted-foreground`}>{suffix}</Text> : null}
      {original && original > cents ? (
        <Text className="text-[12px] text-muted-foreground/60 line-through">{formatMoney(original)}</Text>
      ) : null}
    </View>
  )
}
