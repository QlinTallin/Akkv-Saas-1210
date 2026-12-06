import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildPluginBundle,
  parseOrderListQuery,
  pluginBundleToRecords,
  pluginFsName,
  pluginOrderListToRecords,
  toPluginLines,
  urlBasename,
  type PluginBundle,
} from '../src/lib/plugin'
import type { ApiOrder } from '../src/lib/mappers'

function order(patch: Partial<ApiOrder> = {}): ApiOrder {
  return {
    id: '01JTESTORDER000000000000000',
    orderNo: 'ORD-2026-001',
    userId: 'u1',
    photographer: 'qinglin',
    status: 'selecting',
    serviceType: 'zhengpian',
    packageId: 'p1',
    packageName: '胶片正片',
    packagePrice: 23800,
    guestCount: 1,
    totalAmount: 23800,
    depositAmount: 10000,
    balanceAmount: 13800,
    discountAmount: 0,
    paidAmount: 10000,
    scheduledDate: '2026-12-05',
    slotStart: '10:00',
    slotEnd: '11:00',
    locationType: 'studio',
    locationDetail: '',
    contactName: '小满',
    contactPhone: '13800000000',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...patch,
  }
}

test('插件文件名：fs_name 优先于 url basename', () => {
  assert.equal(
    pluginFsName({ fs_name: 'DSC_0042.JPG', url: 'http://x/abc/thumb.webp', name: '精修01' }),
    'DSC_0042.JPG',
  )
})

test('插件文件名：fs_name 为空时回退 url 的 basename（含 URL 解码）', () => {
  assert.equal(pluginFsName({ fs_name: null, url: 'http://127.0.0.1:3000/uploads/a/IMG_0001.JPG', name: '' }), 'IMG_0001.JPG')
  assert.equal(pluginFsName({ fs_name: '  ', url: '/srv/uploads/2026/12/%E5%B0%8F%E6%BB%A1%2001.JPG', name: '' }), '小满 01.JPG')
  // 带查询参数（OSS 图片处理）也要能剥掉
  assert.equal(
    pluginFsName({ url: 'https://cdn.example.com/delivery/2026/12/DSC_9.jpg?x-oss-process=image/resize,w_480' }),
    'DSC_9.jpg',
  )
})

test('插件文件名：url 也取不到时才回退展示名，全空返回空串', () => {
  assert.equal(pluginFsName({ fs_name: null, url: '', name: '待选图-01' }), '待选图-01')
  assert.equal(pluginFsName({ fs_name: null, url: '', name: null }), '')
})

test('urlBasename：无斜杠 / 反斜杠路径 / 带 hash 都稳定', () => {
  assert.equal(urlBasename('plain.jpg'), 'plain.jpg')
  assert.equal(urlBasename('http://h:3000/uploads/x/y.png#frag'), 'y.png')
  assert.equal(urlBasename('C:\\pics\\a.JPG'), 'a.JPG')
})

test('紧凑包：fs_name 为空的老数据用 url basename 顶上', () => {
  const bundle = buildPluginBundle({
    order: order(),
    statusText: '客户选图',
    customerName: '小满',
    files: [
      { fs_name: 'DSC_0001.JPG', name: '精修01', url: 'http://h/uploads/x/1.webp', kind: 'retouch' },
      { fs_name: null, name: '预览包', url: 'http://h/uploads/x/DSC_0002.JPG?x=1', kind: 'preview' },
    ],
    picked: ['DSC_0001.JPG', '', null],
    messages: [
      { stage: 'retouch', sender: 'customer', body: '肤色再亮一点', created_at: '2026-12-04T10:00:00.000Z' },
    ],
  })
  assert.deepEqual(
    bundle.files.map((f) => f.fsName),
    ['DSC_0001.JPG', 'DSC_0002.JPG'],
  )
  assert.deepEqual(bundle.selections.picked, ['DSC_0001.JPG'])
  assert.equal(bundle.order.statusText, '客户选图')
  assert.equal(bundle.messages.length, 1)
})

test('紧凑包：计划图 + 计划要点（0.1.8 面板右栏只读字段）', () => {
  const bundle = buildPluginBundle({
    order: order(),
    statusText: '准备中',
    customerName: '小满',
    files: [
      { fs_name: 'plan_1.jpg', name: '构图参考 1', url: 'http://192.168.100.249:3000/uploads/a/plan_1.jpg', kind: 'plan' },
      { fs_name: 'plan_2.jpg', name: '', url: 'http://192.168.100.249:3000/uploads/a/plan_2.jpg', kind: 'plan' },
      { fs_name: 'DSC_0001.JPG', name: '精修 01', url: 'http://h/uploads/x/1.webp', kind: 'retouch' },
    ],
    picked: [],
    messages: [],
    plans: [
      { kind: 'client_brief', note: '客户：想要自然一点的侧光' },
      { kind: 'studio_plan', note: '白纱 + 逆光，主灯 8 点方向' },
    ],
  })
  // 只有 kind='plan' 的文件进 planFiles；展示名优先 name，空则回退 fsName
  assert.deepEqual(bundle.planFiles, [
    { name: '构图参考 1', url: 'http://192.168.100.249:3000/uploads/a/plan_1.jpg' },
    { name: 'plan_2.jpg', url: 'http://192.168.100.249:3000/uploads/a/plan_2.jpg' },
  ])
  // 计划文字优先商家排产，其次客户简报
  assert.equal(bundle.planNote, '白纱 + 逆光，主灯 8 点方向')
  assert.equal(bundle.files.length, 3)
})

test('紧凑包：没有计划时 planFiles 为空数组、planNote 为空串', () => {
  const bundle = buildPluginBundle({
    order: order(),
    statusText: '准备中',
    customerName: '小满',
    files: [{ fs_name: 'DSC_1.JPG', name: '精修', url: 'http://h/1.jpg', kind: 'retouch' }],
    picked: [],
    messages: [],
  })
  assert.deepEqual(bundle.planFiles, [])
  assert.equal(bundle.planNote, '')
})

test('行协议：TAB 分隔、控制符折平、空字段占位、count 与 end 收尾', () => {
  const lines = toPluginLines([])
  assert.equal(lines, 'qtna-lines\t1\nend\n')

  const records = pluginBundleToRecords({
    version: 1,
    order: {
      id: 'o1',
      orderNo: 'ORD-1',
      customer: '小满',
      status: 'selecting',
      statusText: '客户选图',
      packageName: '胶片正片',
      scheduledDate: '2026-12-05',
      slotStart: '10:00',
      slotEnd: '11:00',
      photographer: 'qinglin',
    },
    files: [{ fsName: 'DSC_1.JPG', url: 'http://h/u/1.JPG', kind: 'retouch' }],
    selections: { picked: ['DSC_1.JPG'] },
    messages: [{ createdAt: '2026-12-04T10:00:00.000Z', stage: 'retouch', sender: 'customer', body: '第一行\n第二行\t带制表符' }],
  } satisfies PluginBundle)

  const text = toPluginLines(records)
  const rows = text.split('\n')
  assert.equal(rows[0], 'qtna-lines\t1')
  const orderLine = rows.find((r) => r.startsWith('order\t'))!
  assert.equal(orderLine.split('\t').length, 9) // type + 8 字段
  assert.ok(orderLine.includes('客户选图'))
  // 意见正文里的换行 / TAB 不能把行协议拆坏
  const msgLine = rows.find((r) => r.startsWith('msg\t'))!
  assert.equal(msgLine.split('\t').length, 5)
  assert.ok(!msgLine.includes('\n'))
  assert.ok(msgLine.endsWith('第一行 第二行 带制表符'))
  // 空字段（意见无正文时）用 "-" 占位
  const listText = toPluginLines([
    { type: 'order', fields: ['o1', 'ORD-1', '小满', null, '', '2026-12-05', '10:00-11:00', 'qinglin'] },
  ])
  assert.ok(listText.includes('\t-\t'))
  assert.ok(text.includes('count\tfile\t1'))
  assert.equal(rows[rows.length - 2], 'end')
})

test('今日订单列表行协议：状态由后端翻成中文标签', () => {
  const records = pluginOrderListToRecords([order({ contactName: '阿岚' })], (s) => (s === 'selecting' ? '客户选图' : s))
  const text = toPluginLines(records)
  const line = text.split('\n').find((r) => r.startsWith('order\t'))!
  const f = line.split('\t')
  assert.equal(f[1], '01JTESTORDER000000000000000')
  assert.equal(f[2], 'ORD-2026-001')
  assert.equal(f[3], '阿岚')
  assert.equal(f[4], '客户选图')
  assert.equal(f[6], '2026-12-05')
  assert.equal(f[7], '10:00-11:00')
})

test('订单列表筛选：默认不带筛选、limit 300（后台旧行为不变）', () => {
  assert.deepEqual(parseOrderListQuery({}), { limit: 300 })
  assert.deepEqual(parseOrderListQuery({ status: 'selecting' }), { limit: 300 })
})

test('订单列表筛选：filter 视图默认 40，date 仍按后台默认 300', () => {
  assert.deepEqual(parseOrderListQuery({ filter: 'today' }), { filter: 'today', limit: 40 })
  assert.deepEqual(parseOrderListQuery({ filter: 'all' }), { filter: 'all', limit: 40 })
  assert.deepEqual(parseOrderListQuery({ filter: 'recent7' }), { filter: 'recent7', limit: 40 })
  assert.deepEqual(parseOrderListQuery({ date: '2026-12-05' }), { date: '2026-12-05', limit: 300 })
})

test('订单列表筛选：非法 filter/date 忽略，date 优先于 filter', () => {
  assert.deepEqual(parseOrderListQuery({ filter: 'yesterday', date: 'nope' }), { limit: 300 })
  assert.deepEqual(parseOrderListQuery({ filter: 'all', date: '2026-12-05' }), { date: '2026-12-05', limit: 300 })
})

test('订单列表筛选：显式 limit 夹到 1..100', () => {
  assert.equal(parseOrderListQuery({ filter: 'all', limit: '12' }).limit, 12)
  assert.equal(parseOrderListQuery({ filter: 'all', limit: 999 }).limit, 100)
  assert.equal(parseOrderListQuery({ filter: 'all', limit: 0 }).limit, 40)
  assert.equal(parseOrderListQuery({ filter: 'all', limit: 'abc' }).limit, 40)
  assert.equal(parseOrderListQuery({ limit: 999 }).limit, 100)
})
