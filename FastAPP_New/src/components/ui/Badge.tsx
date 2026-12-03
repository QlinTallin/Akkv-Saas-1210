import { Text } from '@tarojs/components'
import type { PropsWithChildren } from 'react'

export type Tone = 'primary' | 'muted' | 'success' | 'warning' | 'danger' | 'info'

const TONES: Record<Tone, string> = {
  primary: 'tag-primary',
  muted: 'tag-muted',
  success: 'tag-success',
  warning: 'tag-warning',
  danger: 'tag-danger',
  info: 'tag-info',
}

export interface BadgeProps extends PropsWithChildren {
  tone?: Tone
  className?: string
}

/** 状态角标：漫展 upcoming/ongoing/ended、订单状态、点数都用它 */
export function Badge({ tone = 'muted', className = '', children }: BadgeProps) {
  return (
    <Text className={`tag ${TONES[tone]} ${className}`}>
      {children}
    </Text>
  )
}
