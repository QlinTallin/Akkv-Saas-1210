import { ICONS, type IconName } from './set'

/**
 * 图标组件。
 *
 * 路径里不留 fill，全部交给父级 currentColor —— 侧栏在深色模式下
 * 只需要换文字色，图标跟着变，不用准备第二套图。
 */
export function Icon({
  name,
  size = 18,
  className,
}: {
  name: IconName
  size?: number
  className?: string
}) {
  const raw = ICONS[name]
  if (!raw) return null
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: raw }}
    />
  )
}

export type { IconName }
