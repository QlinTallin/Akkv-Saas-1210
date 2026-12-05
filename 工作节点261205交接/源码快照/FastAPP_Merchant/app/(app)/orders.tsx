import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Empty, ErrorView, Loading } from '@/components/ui/States'
import { OrderCard } from '@/components/biz/OrderCard'
import { Screen } from '@/components/ui/Screen'
import { Segmented } from '@/components/ui/Segmented'
import { api } from '@/api'
import { useQuery } from '@/hooks/useQuery'
import type { OrderStatus } from '@/lib/order-status'

type Filter = 'all' | OrderStatus

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'waiting_shoot', label: '待拍摄' },
  { value: 'waiting_retouch', label: '待修图' },
  { value: 'retouch_review', label: '试修中' },
  { value: 'pending_balance', label: '待收尾款' },
  { value: 'delivered', label: '已交付' },
]

export default function Orders() {
  const router = useRouter()
  const [filter, setFilter] = useState<Filter>('all')
  const q = useQuery('orders:all', () => api.adminOrders({}))

  const all = q.data ?? []
  const list = filter === 'all' ? all : all.filter((o) => o.status === filter)

  return (
    <Screen refreshing={q.loading} onRefresh={q.reload}>
      <Segmented options={FILTERS} value={filter} onChange={setFilter} scroll />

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
