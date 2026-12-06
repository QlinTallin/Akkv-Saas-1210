import { useRouter } from 'expo-router'
import { useMemo, useState } from 'react'
import { Empty, ErrorView, Loading } from '@/components/ui/States'
import { OrderCard } from '@/components/biz/OrderCard'
import { Screen } from '@/components/ui/Screen'
import { Segmented } from '@/components/ui/Segmented'
import { api } from '@/api'
import { useQuery } from '@/hooks/useQuery'
import { FLOW, statusMeta, type OrderStatus } from '@/lib/order-status'

type Filter = 'all' | OrderStatus

/**
 * 筛选项直接由 FLOW + statusMeta 生成：
 * 以后再加状态，只要 order-status.ts 的 FLOW 改了，这里自动多一个筛选项，
 * 不会再出现「订单一进 copying，页面上找不到这个状态的入口」。
 */
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: '全部' },
  ...FLOW.map((s0) => ({ value: s0 as Filter, label: statusMeta(s0).label })),
  { value: 'cancelled', label: statusMeta('cancelled').label },
]

export default function Orders() {
  const router = useRouter()
  const [filter, setFilter] = useState<Filter>('all')
  const q = useQuery('orders:all', () => api.adminOrders({}))

  const all = q.data ?? []
  const list = filter === 'all' ? all : all.filter((o) => o.status === filter)
  const options = useMemo(() => FILTERS, [])

  return (
    <Screen refreshing={q.loading} onRefresh={q.reload}>
      <Segmented options={options} value={filter} onChange={setFilter} scroll />

      {q.loading && !q.data ? <Loading /> : null}
      {q.error ? <ErrorView message={q.error} onRetry={q.reload} /> : null}
      {!q.loading && !q.error && !list.length ? (
        <Empty title="这里还没有订单" description="客户在小程序下单后会自动出现在这里。" />
      ) : null}

      {list.map((o) => (
        <OrderCard
          key={o.id}
          order={o}
          showContact
          onPress={() => router.push(`/order/${o.id}`)}
        />
      ))}
    </Screen>
  )
}
