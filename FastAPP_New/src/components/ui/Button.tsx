import { View } from '@tarojs/components'
import type { PropsWithChildren, ReactNode } from 'react'
import { Spinner } from './Spinner'

export type ButtonVariant = 'primary' | 'default' | 'ghost' | 'danger' | 'link'
export type ButtonSize = 'sm' | 'md' | 'lg'

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'neu-btn-primary text-white',
  default: 'neu-btn text-foreground',
  ghost: 'bg-transparent text-muted-foreground',
  danger: 'bg-destructive text-white',
  link: 'bg-transparent text-primary px-0',
}

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-[15px] rounded-xl',
  md: 'h-10 px-4 text-[15px] rounded-2xl',
  lg: 'h-12 px-6 text-base rounded-2xl',
}

export interface ButtonProps extends PropsWithChildren {
  variant?: ButtonVariant
  size?: ButtonSize
  block?: boolean
  disabled?: boolean
  loading?: boolean
  icon?: ReactNode
  className?: string
  onClick?: () => void
}

/** 唯一按钮组件。原生 button 的默认底色在 WXSS 里很难压，所以全部用 View + hoverClass */
export function Button({
  variant = 'default',
  size = 'md',
  block = false,
  disabled = false,
  loading = false,
  icon,
  className = '',
  children,
  onClick,
}: ButtonProps) {
  const inactive = disabled || loading
  return (
    <View
      className={[
        'inline-flex items-center justify-center gap-1 font-medium transition-transform',
        VARIANTS[variant],
        variant === 'link' ? 'h-auto text-[15px]' : SIZES[size],
        block ? 'w-full' : '',
        inactive ? 'opacity-50' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      hoverClass={inactive ? 'none' : 'neu-btn-active'}
      hoverStayTime={80}
      onClick={() => {
        if (!inactive) onClick?.()
      }}
    >
      {loading ? <Spinner size="sm" /> : icon}
      {children}
    </View>
  )
}
