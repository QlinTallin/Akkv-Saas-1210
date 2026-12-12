import test from 'node:test'
import assert from 'node:assert/strict'
import { mapOrder, shootMinutesOf } from '../src/lib/mappers'
import type { OrderRow } from '../src/lib/mappers'

// bug2（真机）：桌面端「确认收到尾款」只把 status 写成 delivered，没写 delivered_at，
// 客户侧拿到的就是"已交付但没有交付时间"，小程序按交付时间刷新/展示时看起来卡在待支付尾款。
// 这里锁死 mapOrder 的交付字段映射：有值必须透出，空值不许造。
function row(over: Partial<OrderRow> = {}): OrderRow {
  return {
    id: 'o1',
    order_no: 'ORD202612061806017919',
    user_id: 'u1',
    photographer: 'qinglin',
    status: 'delivered',
    service_type: 'zhengpian',
    package_id: 'pkg-zp-single',
    package_name: '单人正片',
    package_price: 23800,
    guest_count: 1,
    total_amount: 17800,
    deposit_amount: 5300,
    balance_amount: 12500,
    discount_amount: 0,
    paid_amount: 17800,
    scheduled_date: '2026-12-27',
    slot_start: '14:00',
    slot_end: '16:00',
    location_type: 'outdoor',
    location_detail: '',
    contact_name: '测试客户',
    contact_phone: '17333537970',
    contact_wechat: null,
    coupon_id: null,
    download_url: null,
    site_map_url: null,
    retouch_images: null,
    note: null,
    created_at: '2026-12-06 18:06:01.754',
    updated_at: '2026-12-06 18:06:16.584',
    ...over,
  }
}

test('已交付订单：status=delivered 且 delivered_at 映射成 deliveredAt', () => {
  const o = mapOrder(row({ delivered_at: '2026-12-06 18:06:16.584' }))
  assert.equal(o.status, 'delivered')
  assert.equal(o.deliveredAt, '2026-12-06 18:06:16.584')
})

test('delivered_at 为 NULL 时不造字段（客户侧不会显示假的交付时间）', () => {
  const o = mapOrder(row({ delivered_at: null }))
  assert.equal('deliveredAt' in o, false)
})

test('没有真实成品链接时 downloadUrl 不出现（bug3：不许兜底假链接）', () => {
  assert.equal('downloadUrl' in mapOrder(row({ download_url: null })), false)
  assert.equal('downloadUrl' in mapOrder(row({ download_url: '' })), false)
})

test('有真实成品链接时透出 downloadUrl：换成短时签名地址，不再是原图直链', () => {
  const url = 'http://192.168.100.249:3000/uploads/t-default/delivery/2026/12/x.jpg'
  const downloadUrl = mapOrder(row({ download_url: url })).downloadUrl
  assert.match(String(downloadUrl), /\/api\/files\/signed\/[A-Za-z0-9_-]+\.[0-9a-f]{64}$/)
  assert.notEqual(downloadUrl, url)
  // 外部网盘链接不是我们存储的，不能乱签名，原样透出
  const external = 'https://pan.baidu.com/s/abc?pwd=1234'
  assert.equal(mapOrder(row({ download_url: external })).downloadUrl, external)
})

test('started_at 映射成 startedAt（bug4 结束拍摄的时长基准）', () => {
  const o = mapOrder(row({ started_at: '2026-12-06 17:48:11.094' }))
  assert.equal(o.startedAt, '2026-12-06 17:48:11.094')
})

test('shootMinutes = ceil(结束 - 打卡)，未结束为 null（bug4）', () => {
  const ended = mapOrder(
    row({ started_at: '2026-12-06 17:48:11.094', shoot_ended_at: '2026-12-06 18:36:11.094' }),
  )
  assert.equal(ended.shootEndedAt, '2026-12-06 18:36:11.094')
  assert.equal(ended.shootMinutes, 48)

  // 47 分 30 秒 → 向上取整 48，不能显示 47（安卓端"拍摄 48 分钟·不含路程"）
  const rounded = mapOrder(
    row({ started_at: '2026-12-06 17:48:11.094', shoot_ended_at: '2026-12-06 18:35:41.094' }),
  )
  assert.equal(rounded.shootMinutes, 48)

  // 还在拍：没有结束时刻
  const ongoing = mapOrder(row({ started_at: '2026-12-06 17:48:11.094', shoot_ended_at: null }))
  assert.equal(ongoing.shootMinutes, null)
  assert.equal('shootEndedAt' in ongoing, false)

  // 没打卡：没有起点
  assert.equal(mapOrder(row({ started_at: null, shoot_ended_at: null })).shootMinutes, null)
  // 脏数据（结束早于开始）不返回负数
  assert.equal(
    mapOrder(row({ started_at: '2026-12-06 18:00:00.000', shoot_ended_at: '2026-12-06 17:00:00.000' }))
      .shootMinutes,
    null,
  )
})

test('shootMinutesOf 直接校验（导出给路由/前端算时长的同一实现）', () => {
  assert.equal(shootMinutesOf('2026-12-06 17:48:11.094', '2026-12-06 18:36:11.094'), 48)
  assert.equal(shootMinutesOf('2026-12-06 17:48:11.094', null), null)
})
