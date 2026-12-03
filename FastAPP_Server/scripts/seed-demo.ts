/**
 * 演示数据：60 张订单 + 设备关联，用来验收"设备收益"和"数据看板"。
 *
 * 三条原则：
 *   1. 价格取真实套餐价，不随机编——否则算出来的设备收益没有参考价值
 *   2. 全部打 is_demo = 1，`npm run demo:clear` 一条 SQL 清干净
 *   3. 时间跨 6 个月，状态按时间推进（过去的已交付、近期的待拍），这样趋势图才像真的
 *
 * 用法：
 *   npm run demo:seed     生成
 *   npm run demo:clear    清除
 */
import { config } from '../src/config'
import mysql from 'mysql2/promise'
import { newId } from '../src/lib/id'

const DAY = 86_400_000

/** 设备财务数据：真实二手行情，方便你判断"这台该不该卖" */
const EQUIPMENT_VALUE: Array<[string, number, string, number, number]> = [
  // id, 购入价(分), 购入日期, 折旧月数, 累计维修(分)
  ['eq-1', 1_480_000, '2024-03-15', 48, 120_000], // A7M4
  ['eq-2', 1_150_000, '2025-09-20', 48, 0], // A7C II
  ['eq-3', 780_000, '2024-06-10', 60, 30_000], // 35 1.4
  ['eq-4', 1_120_000, '2025-11-02', 60, 0], // 85 1.4（新买，出场少）
  ['eq-5', 1_380_000, '2023-08-01', 60, 210_000], // 24-70
  ['eq-6', 195_000, '2024-01-20', 60, 45_000], // AD200
  ['eq-7', 92_000, '2024-01-20', 60, 0], // SL60W
  ['eq-8', 28_000, '2024-01-20', 60, 0], // 反光板
]

/** 按套系挂设备：正片带双镜头，场照带机顶闪，团片加灯 */
const KIT: Record<string, Array<[string, 'primary' | 'extra' | 'backup']>> = {
  'pkg-zp-single': [
    ['eq-1', 'primary'],
    ['eq-5', 'primary'],
    ['eq-4', 'backup'],
  ],
  'pkg-zp-double': [
    ['eq-1', 'primary'],
    ['eq-5', 'primary'],
    ['eq-3', 'extra'],
  ],
  'pkg-zp-group': [
    ['eq-1', 'primary'],
    ['eq-2', 'primary'],
    ['eq-3', 'extra'],
    ['eq-6', 'extra'],
  ],
  'pkg-cz-single': [
    ['eq-2', 'primary'],
    ['eq-3', 'primary'],
    ['eq-6', 'extra'],
  ],
  'pkg-cz-group': [
    ['eq-2', 'primary'],
    ['eq-3', 'primary'],
    ['eq-6', 'extra'],
    ['eq-8', 'extra'],
  ],
}

const CUSTOMERS = [
  ['林小满', '13800001111'],
  ['陈雨桐', '13800002222'],
  ['周子墨', '13800003333'],
  ['苏晚', '13800004444'],
  ['何书宁', '13800005555'],
  ['顾南风', '13800006666'],
  ['许星野', '13800007777'],
  ['沈知微', '13800008888'],
]

async function main(): Promise<void> {
  const clear = process.argv.includes('--clear')
  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    multipleStatements: true,
    charset: 'utf8mb4',
  })

  if (clear) {
    const [u] = await conn.query('DELETE FROM equipment_usage')
    const [o] = await conn.query('DELETE FROM orders WHERE is_demo = 1')
    const [ol] = await conn.query('DELETE FROM order_logs WHERE order_id LIKE ?', ['demo-%'])
    console.log(
      `[demo] 已清除：设备关联 ${(u as { affectedRows: number }).affectedRows} 条、订单 ${(o as { affectedRows: number }).affectedRows} 条、日志 ${(ol as { affectedRows: number }).affectedRows} 条`,
    )
    await conn.end()
    return
  }

  const [dup] = await conn.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS n FROM orders WHERE is_demo = 1')
  if (Number(dup[0].n) > 0) {
    console.log(`[demo] 已经有 ${dup[0].n} 条演示订单，跳过。要重来先 npm run demo:clear`)
    await conn.end()
    return
  }

  for (const [id, price, bought, months, maintain] of EQUIPMENT_VALUE) {
    await conn.query(
      'UPDATE equipment SET purchase_price = ?, purchased_at = ?, expect_months = ?, maintenance_cost = ? WHERE id = ?',
      [price, bought, months, maintain, id],
    )
  }

  const [pkgRows] = await conn.query<mysql.RowDataPacket[]>(
    'SELECT id, name, price, service_type, per_person FROM packages WHERE active = 1 ORDER BY sort',
  )
  const pkgs = pkgRows as Array<Record<string, unknown>>
  const [userRows] = await conn.query<mysql.RowDataPacket[]>('SELECT id FROM users LIMIT 1')
  const userId = String((userRows[0] as { id: string }).id)

  const today = new Date()
  let seq = 0
  const usedDates = new Set<string>()

  for (let i = 0; i < 60; i++) {
    // 过去 180 天里随机一天，跳过周一（休息日）与重复日期+人组合
    const daysAgo = Math.floor(Math.random() * 180)
    const d = new Date(today.getTime() - daysAgo * DAY)
    if (d.getDay() === 1) continue
    const date = d.toISOString().slice(0, 10)
    const photographer = Math.random() < 0.55 ? 'qinglin' : 'xiaqi'
    if (usedDates.has(`${date}-${photographer}`)) continue
    usedDates.add(`${date}-${photographer}`)

    const pkg = pkgs[Math.floor(Math.random() * pkgs.length)]
    const perPerson = Number(pkg.per_person)
    const guests = perPerson ? 5 + Math.floor(Math.random() * 2) : 1
    const price = Number(pkg.price)
    const total = perPerson ? price * guests : price
    const deposit = Math.round((total * 0.3) / 100) * 100
    const durationMin = pkg.service_type === 'changzhao' ? 40 : 120

    // 状态按时间推进：7 天前以前的基本已交付，近 7 天的还在流程里
    let status = 'delivered'
    let paid = total
    if (daysAgo <= 3) {
      status = 'pending_deposit'
      paid = 0
    } else if (daysAgo <= 7) {
      status = 'waiting_shoot'
      paid = deposit
    } else if (daysAgo <= 14) {
      status = 'retouch_review'
      paid = deposit
    } else if (daysAgo <= 21) {
      status = 'pending_balance'
      paid = deposit
    }

    const startHour = 10 + Math.floor(Math.random() * 8)
    const start = `${String(startHour).padStart(2, '0')}:00`
    const endMin = startHour * 60 + durationMin
    const end = `${String(Math.floor(endMin / 60)).padStart(2, '0')}:${String(endMin % 60).padStart(2, '0')}`
    const [name, phone] = CUSTOMERS[i % CUSTOMERS.length]
    const id = `demo-${newId()}`
    seq++

    await conn.query(
      `INSERT INTO orders (id, order_no, user_id, photographer, status, service_type, package_id, package_name,
        package_price, guest_count, total_amount, deposit_amount, balance_amount, paid_amount,
        scheduled_date, slot_start, slot_end, location_type, location_detail, contact_name, contact_phone,
        duration_min, buffer_min, is_demo, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`,
      [
        id,
        `DEMO${String(seq).padStart(8, '0')}`,
        userId,
        photographer,
        status,
        pkg.service_type,
        pkg.id,
        pkg.name,
        price,
        guests,
        total,
        deposit,
        total - deposit,
        paid,
        date,
        start,
        end,
        pkg.service_type === 'changzhao' ? 'comic_con' : 'outdoor',
        pkg.service_type === 'changzhao' ? 'CP30 · 3 号馆' : '朝阳公园 · 北门',
        name,
        phone,
        durationMin,
        30,
        `${date} ${start}:00`,
        `${date} ${start}:00`,
      ],
    )

    for (const [equipmentId, role] of KIT[String(pkg.id)] ?? []) {
      await conn.query(
        'INSERT INTO equipment_usage (order_id, equipment_id, role) VALUES (?,?,?)',
        [id, equipmentId, role],
      )
    }
  }

  const [cnt] = await conn.query<mysql.RowDataPacket[]>(
    'SELECT COUNT(*) AS n, SUM(total_amount) AS total FROM orders WHERE is_demo = 1',
  )
  const [usage] = await conn.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS n FROM equipment_usage')
  console.log(
    `[demo] 生成 ${cnt[0].n} 张演示订单，合计应收 ¥${(Number(cnt[0].total) / 100).toFixed(0)}，设备关联 ${usage[0].n} 条`,
  )
  await conn.end()
}

main().catch((err: unknown) => {
  console.error('[demo] 失败：', err)
  process.exit(1)
})
