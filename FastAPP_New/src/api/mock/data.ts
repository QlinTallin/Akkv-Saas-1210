import { addDays, daysInMonth, todayStr, weekdayIndex } from '@/shared/format'
import { generateSlots } from '@/shared/slots'
import type {
  ComicCon,
  Coupon,
  Equipment,
  Order,
  Notice,
  Partner,
  Photo,
  PhotoPackage,
  Photographer,
  DayDetail,
  DayStatus,
  ScheduleDay,
  SiteConfig,
  SiteContent,
  Studio,
} from '@/shared/types'

/**
 * 本地模拟数据 —— 只在 TARO_APP_USE_MOCK=1 时生效。
 * 作用：后端还没上线时，小程序可以完整跑通"看内容 → 选档期 → 下单 → 看订单"全链路。
 * 接上真后端后，把 .env 的 TARO_APP_USE_MOCK 改成 0，这份数据不会被打进包（tree-shake 后仅剩空壳）。
 */

const img = (seed: string, w = 750, h = 1000) => `https://picsum.photos/seed/${seed}/${w}/${h}`

export const STUDIO: Studio = {
  name: '两小只摄影',
  enName: 'Qlin',
  tagline: '记录每一次心动，定格你的二次元',
  intro:
    '两小只摄影是一支专注二次元摄影的独立团队。我们没有固定影棚，因为最好的取景地，永远是你想去的地方。客户预约后我们前往你指定的地点拍摄，漫展期间我们就在漫展现场。',
  mode: '外拍 · 漫展现场',
  phone: '17333537970',
  wechat: '两小只摄影',
  foundedYear: 2020,
}

export const PACKAGES: PhotoPackage[] = [
  {
    id: 'pkg-zp-single',
    name: '单人正片',
    description: 'Cosplay / 汉服 / 二次元',
    price: 23800,
    duration: '1–1.5 小时',
    tags: ['正片', '单人', '精修 9 张'],
    serviceType: 'zhengpian',
  },
  {
    id: 'pkg-zp-double',
    name: '双人正片',
    description: '双人 CP / 同框合影',
    price: 30000,
    duration: '1.5–2 小时',
    tags: ['正片', '双人', '精修 12 张'],
    serviceType: 'zhengpian',
  },
  {
    id: 'pkg-zp-group',
    name: '团片正片',
    description: '5 人起，多人团片',
    price: 8800,
    duration: '2–3 小时',
    tags: ['正片', '团片', '88/人', '5人起'],
    serviceType: 'zhengpian',
    perPerson: true,
    minGuests: 5,
  },
  {
    id: 'pkg-cz-single',
    name: '单人场照',
    description: '漫展现场跟拍',
    price: 12800,
    duration: '40 分钟',
    tags: ['场照', '单人', '精修 5 张'],
    serviceType: 'changzhao',
  },
  {
    id: 'pkg-cz-group',
    name: '团片场照',
    description: '3 人起，现场多人',
    price: 6800,
    duration: '1 小时',
    tags: ['场照', '团片', '68/人', '3人起'],
    serviceType: 'changzhao',
    perPerson: true,
    minGuests: 3,
  },
]

export const PHOTOS: Photo[] = [
  { id: 'ph-1', url: img('qlin-a'), title: '「月下狐」正片', category: 'qinglin', brandId: 'pt-2', featured: true, hero: true, ratio: 0.75 },
  { id: 'ph-2', url: img('qlin-b'), title: '和风庭院', category: 'qinglin', brandId: 'pt-2', featured: true, ratio: 0.75 },
  { id: 'ph-3', url: img('xiaqi-a'), title: '赛博夜战', category: 'xiaqi', brandId: 'pt-3', featured: true, ratio: 0.66 },
  { id: 'ph-4', url: img('xiaqi-b'), title: '废土行者', category: 'xiaqi', brandId: 'pt-3', ratio: 0.8 },
  { id: 'ph-5', url: img('comic-a'), title: 'CP30 场照', category: 'comic', brandId: 'pt-1', featured: true, ratio: 0.75 },
  { id: 'ph-6', url: img('comic-b'), title: '漫展群像', category: 'comic', brandId: 'pt-1', ratio: 1.2 },
  { id: 'ph-7', url: img('cos-a'), title: '白裙与光', category: 'cos', brandId: 'pt-2', ratio: 0.75 },
  { id: 'ph-8', url: img('cos-b'), title: '红黑之约', category: 'cos', brandId: 'pt-3', ratio: 0.66 },
  { id: 'ph-9', url: img('cos-c'), title: '雨后街头', category: 'cos', brandId: 'pt-3', ratio: 0.8 },
]

const today = todayStr()

export const COMIC_CONS: ComicCon[] = [
  {
    id: 'con-cp30',
    name: 'CP30 上海同人祭',
    coverUrl: img('cp30', 900, 560),
    startDate: addDays(today, -1),
    endDate: addDays(today, 2),
    location: '上海 · 国家会展中心',
    description: '现场接场照与正片，可提前锁定时段',
    media: [
      { id: 'cm-cp30-1', url: img('cp30-poster', 900, 560), kind: 'poster', sort: 0 },
      { id: 'cm-cp30-2', url: img('cp30-stage', 900, 560), kind: 'poster', sort: 1 },
      { id: 'cm-cp30-3', url: img('cp30-banner', 1200, 400), kind: 'banner', sort: 2 },
    ],
  },
  {
    id: 'con-cd28',
    name: 'CD28 成都同人祭',
    coverUrl: img('cd28', 900, 560),
    startDate: addDays(today, 21),
    endDate: addDays(today, 23),
    location: '成都 · 中国西部国际博览城',
    description: '已确认参展，档期开放预约',
    media: [
      { id: 'cm-cd28-1', url: img('cd28-poster', 900, 560), kind: 'poster', sort: 0 },
      { id: 'cm-cd28-2', url: img('cd28-booth', 900, 560), kind: 'poster', sort: 1 },
    ],
  },
  {
    id: 'con-gz',
    name: '萤火虫漫展 · 广州',
    coverUrl: img('gz34', 900, 560),
    startDate: addDays(today, -45),
    endDate: addDays(today, -43),
    location: '广州 · 保利世贸博览馆',
    description: '已结束，返图可到客片页查看',
    media: [{ id: 'cm-gz-1', url: img('gz34-poster', 900, 560), kind: 'poster', sort: 0 }],
  },
]

export const EQUIPMENT: Equipment[] = [
  { id: 'eq-1', name: 'Sony A7M4', category: 'body', brand: 'Sony', icon: 'i-mdi-camera' },
  { id: 'eq-2', name: 'Sony A7C2', category: 'body', brand: 'Sony', icon: 'i-mdi-camera' },
  { id: 'eq-3', name: '24-70mm F2.8 GM II', category: 'lens', brand: 'Sony', icon: 'i-mdi-camera-iris' },
  { id: 'eq-4', name: '35mm F1.4 GM', category: 'lens', brand: 'Sony', icon: 'i-mdi-camera-iris' },
  { id: 'eq-5', name: '85mm F1.4 GM', category: 'lens', brand: 'Sony', icon: 'i-mdi-camera-iris' },
  { id: 'eq-6', name: 'Godox AD200 Pro', category: 'light', brand: 'Godox', icon: 'i-mdi-flash' },
  { id: 'eq-7', name: '柔光箱 120cm', category: 'light', brand: 'Godox', icon: 'i-mdi-flash-outline' },
  { id: 'eq-8', name: '大疆 RS4 稳定器', category: 'gear', brand: 'DJI', icon: 'i-mdi-video-stabilization' },
]

export const PARTNERS: Partner[] = [
  { id: 'pt-1', name: 'CP 同人祭主办', category: '漫展合作', icon: 'i-mdi-ticket-confirmation' },
  { id: 'pt-2', name: '青衫汉服馆', category: '服装支持', icon: 'i-mdi-hanger' },
  { id: 'pt-3', name: '柊化妆造工作室', category: '妆造支持', icon: 'i-mdi-palette' },
]

export const NOTICES: Notice[] = [
  {
    id: 'nt-1',
    title: '12 月漫展档期已开放预约',
    content:
      '12 月 13-15 日 CP 同人祭现场跟拍已开放预约，每天限 6 组。漫展期间不接棚拍，外景请预约周末上午。',
    publishedAt: '2026-11-20',
    pinned: true,
  },
  {
    id: 'nt-2',
    title: '春节前后暂停接单说明',
    content:
      '2027 年 1 月 20 日至 2 月 5 日暂停接单，期间可正常下单预约 2 月 6 日之后的档期，定金照常支付。',
    publishedAt: '2026-11-15',
  },
  {
    id: 'nt-3',
    title: '成片交付改为网盘链接',
    content:
      '为保护原图与隐私，成片统一通过网盘链接交付，链接有效期 30 天。请在收到后及时转存到自己的网盘。',
    publishedAt: '2026-11-02',
  },
]

export const TEXTS: Record<string, string> = {
  'home.featured': '精选客片',
  'home.packages': '拍摄套餐',
  'home.comicCons': '漫展计划',
  'home.equipment': '拍摄设备',
  'home.partners': '本站品牌',
  'home.cta': '现在就预约一次外拍',
  'booking.title': '预约拍摄',
  'notice.title': '公告',
}

export const COUPONS: Coupon[] = [
  {
    id: 'cp-new',
    name: '新客立减 30 元',
    type: 'amount',
    value: 3000,
    minAmount: 20000,
    validFrom: addDays(today, -30),
    validTo: addDays(today, 60),
    targetType: 'all',
  },
  {
    id: 'cp-zp',
    name: '正片 88 折',
    type: 'percent',
    value: 88,
    minAmount: 0,
    validFrom: addDays(today, -30),
    validTo: addDays(today, 30),
    targetType: 'zhengpian',
  },
  {
    id: 'cp-cz',
    name: '场照立减 20 元',
    type: 'amount',
    value: 2000,
    minAmount: 10000,
    validFrom: addDays(today, -10),
    validTo: addDays(today, 20),
    targetType: 'changzhao',
  },
]

/** 生成某摄影师某月的排期：周一休息，其余日 3 个时段，已被约满的按日期哈希决定 */
export function buildSchedule(monthKey: string, photographer: Photographer): ScheduleDay[] {
  const [y, m] = monthKey.split('-').map(Number)
  const total = daysInMonth(monthKey)
  const days: ScheduleDay[] = []

  for (let d = 1; d <= total; d += 1) {
    const date = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    const wd = weekdayIndex(date)
    const isPast = date < todayStr()

    if (wd === 0) {
      days.push({ date, photographer, mode: null, status: 'rest', slots: [] })
      continue
    }

    const seed = Number(date.replace(/-/g, '')) % 7
    const capacity = 1
    const slots = [
      { id: `${date}-am`, start: '10:00', end: '12:00', capacity, booked: seed === 1 ? 1 : 0 },
      { id: `${date}-pm`, start: '14:00', end: '16:00', capacity, booked: seed === 2 || seed === 5 ? 1 : 0 },
      { id: `${date}-ev`, start: '16:30', end: '18:30', capacity, booked: seed === 3 ? 1 : 0 },
    ].filter(s => !isPast)

    const bookedAll = slots.length > 0 && slots.every(s => s.booked >= s.capacity)
    days.push({
      date,
      photographer,
      mode: seed % 3 === 0 ? 'changzhao' : 'zhengpian',
      status: isPast || bookedAll ? (isPast ? 'rest' : 'full') : 'open',
      location: seed % 3 === 0 ? '漫展现场' : undefined,
      slots: isPast ? [] : slots,
    })
  }

  return days
}

export const DEMO_ORDERS: Order[] = [
  {
    id: 'ord-1001',
    orderNo: 'ORD20261128001',
    userId: 'u-demo',
    photographer: 'qinglin',
    status: 'pending_deposit',
    serviceType: 'zhengpian',
    packageId: 'pkg-zp-single',
    packageName: '单人正片',
    packagePrice: 23800,
    guestCount: 1,
    totalAmount: 23800,
    depositAmount: 7200,
    balanceAmount: 16600,
    discountAmount: 0,
    paidAmount: 0,
    scheduledDate: addDays(today, 5),
    slotStart: '14:00',
    slotEnd: '16:00',
    locationType: 'outdoor',
    locationDetail: '朝阳公园 · 北门银杏大道',
    contactName: '林同学',
    contactPhone: '17333537970',
    contactWechat: 'linxx',
    createdAt: addDays(today, -1),
    updatedAt: addDays(today, -1),
  },
  {
    id: 'ord-1002',
    orderNo: 'ORD20261112007',
    userId: 'u-demo',
    photographer: 'xiaqi',
    status: 'waiting_shoot',
    serviceType: 'changzhao',
    packageId: 'pkg-cz-single',
    packageName: '单人场照',
    packagePrice: 12800,
    guestCount: 1,
    totalAmount: 9800,
    depositAmount: 5000,
    balanceAmount: 4800,
    discountAmount: 3000,
    paidAmount: 5000,
    scheduledDate: addDays(today, 2),
    slotStart: '10:00',
    slotEnd: '12:00',
    locationType: 'comic_con',
    locationDetail: 'CP30 · 3 号馆 B12 展位旁',
    contactName: '林同学',
    contactPhone: '17333537970',
    couponId: 'cp-new',
    createdAt: addDays(today, -12),
    updatedAt: addDays(today, -10),
  },
]

/** 某天某摄影师在某个套系时长下的可用时段（mock 版，算法与后端一致） */
export function buildDayDetail(date: string, photographer: Photographer, packageId: string): DayDetail {
  const pkg = PACKAGES.find(p => p.id === packageId)
  const hours = CONFIG.businessHours
  const durationMin = pkg?.durationMin ?? hours.defaultDurationMin
  const bufferMin = pkg?.bufferMin ?? hours.defaultBufferMin

  const booked = DEMO_ORDERS.filter(
    o => o.scheduledDate === date && o.photographer === photographer && o.status !== 'cancelled',
  ).map(o => ({ start: o.slotStart, end: o.slotEnd }))

  const isPast = date < todayStr()
  const status: DayStatus = weekdayIndex(date) === 0 || isPast ? 'rest' : 'open'
  const slots = status === 'rest' ? [] : generateSlots({
    opensAt: hours.opensAt,
    closesAt: hours.closesAt,
    durationMin,
    bufferMin,
    booked,
  })

  return { date, photographer, status, mode: null, durationMin, bufferMin, slots }
}

export const CONFIG: SiteConfig = {
  photographers: [
    { value: 'qinglin', label: '青麟', intro: '偏冷调，擅长大光比与夜景', active: true },
    { value: 'xiaqi', label: '夏七', intro: '偏暖调，擅长柔光与和风', active: true },
  ],
  payment: { depositRate: 0.3, minDepositCents: 5000, onlineEnabled: true },
  businessHours: {
    opensAt: '10:00',
    closesAt: '19:00',
    defaultDurationMin: 120,
    defaultBufferMin: 30,
    minSellableMin: 30,
    closedWeekdays: [0],
  },
  categories: [
    { value: 'all', label: '全部' },
    { value: 'qinglin', label: '青麟' },
    { value: 'xiaqi', label: '夏七' },
    { value: 'comic', label: '漫展场照' },
    { value: 'cos', label: 'COS 正片' },
  ],
  policies: {
    deposit:
      '定金用于锁定档期，拍摄前 7 天可免费改签一次；拍摄前 3 天内取消，定金不退但可转让他人。',
    delivery: '试修图确认后 7 个工作日内交付成片网盘链接，链接有效期 30 天。',
    'booking.tips_brief': [
      '档期以支付定金为准，未付定金的预约会在 2 小时后自动释放',
      '拍摄前 7 天可免费改签一次，改签以当时的可约档期为准',
      '正片含精修与全部原片，场照当天可出图，成片走网盘链接交付',
      '预约即视为同意《预约须知》全部条款，请提交前仔细阅读',
    ].join('\n'),
    'booking.tips': [
      '【一、档期与定金】',
      '预约提交后 2 小时内未支付定金，档期会自动释放，需重新预约。',
      '定金为总价的 30%（单人正片最低 50 元），支付后档期即锁定，客服会电话与您确认拍摄细节。',
      '【二、改签与取消】',
      '拍摄前 7 天（含）可免费改签一次，改签以当时的可约档期为准。',
      '拍摄前 3 天内取消或改签，定金不退，但可将名额转让他人。',
      '因不可抗力（极端天气、场馆临时闭馆）导致无法拍摄，双方可协商全额退还定金或改期。',
      '【三、拍摄与出片】',
      '正片含精修与全部原片，正常出片周期为拍摄后 7 个工作日；漫展场照当天可出图。',
      '试修图会在交付前发您确认，可提一次修改意见；确认收图后进入尾款环节。',
      '成片通过第三方网盘链接交付，链接有效期 30 天，请及时转存。',
      '【四、注意事项】',
      '请按约定时间到达拍摄地点，迟到超过 30 分钟视为放弃本次拍摄，定金不退。',
      '未成年人需由监护人陪同并同意拍摄，涉及他人肖像的内容需自行取得授权。',
      '我们不会将您的照片用于商业用途，除非另行取得您的书面同意。',
    ].join('\n'),
  },
}

export function siteContent(): SiteContent {
  return {
    studio: STUDIO,
    packages: PACKAGES,
    photos: PHOTOS,
    comicCons: COMIC_CONS,
    equipment: EQUIPMENT,
    partners: PARTNERS,
    notices: NOTICES,
    texts: TEXTS,
    config: CONFIG,
  }
}
