import { Badge } from '@/components/ui/Badge'
import { ORDER_STATUS_META } from '@/shared/constants'
import type { OrderStatus } from '@/shared/types'

export interface StatusTagProps {
  status: OrderStatus
  /** 用短文案（列表用），默认长文案 */
  short?: boolean
  className?: string
}

/** 订单状态标签：颜色与文案只从 ORDER_STATUS_META 来，不散落在页面里 */
export function StatusTag({ status, short = false, className = '' }: StatusTagProps) {
  const meta = ORDER_STATUS_META[status]
  return (
    <Badge tone={meta.tone} className={className}>
      {short ? meta.short : meta.label}
    </Badge>
  )
}
