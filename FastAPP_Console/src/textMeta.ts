/**
 * 站点文案的"人话索引"。
 *
 * 为什么要这张表：texts 表里存的是 `home.section_featured` 这种 key，
 * 运营看到的是"首页·精选客片 的区块标题"，改文案时得知道这句话显示在哪个位置。
 * 新增文案 key 时在这里补一行，界面上就不会掉进"未归类"。
 */

export interface TextMeta {
  /** 分组：界面上按这个分段 */
  group: string
  /** 人话标题 */
  label: string
  /** 显示在哪个位置（给运营看的） */
  where: string
  /** 长文本用 textarea */
  multiline?: boolean
  /** true = 不在文案列表里显示（值其实存在别的地方，列出来只会是个空输入框） */
  hidden?: boolean
}

export const TEXT_GROUPS = ['工作室信息（首页头图）', '首页各区块标题', '其它'] as const

export const TEXT_META: Record<string, TextMeta> = {
  'studio.name': { group: '工作室信息（首页头图）', label: '工作室名称', where: '首页顶部大图上的大字' },
  'studio.en_name': { group: '工作室信息（首页头图）', label: '英文名 / 简称', where: '页脚版权行' },
  'studio.tagline': { group: '工作室信息（首页头图）', label: '标语', where: '首页大图名称下面那行' },
  'studio.intro': { group: '工作室信息（首页头图）', label: '工作室简介', where: '首页大图底部的说明', multiline: true },
  'studio.mode': { group: '工作室信息（首页头图）', label: '拍摄方式标签', where: '首页大图右下角的小胶囊' },
  'studio.phone': { group: '工作室信息（首页头图）', label: '电话', where: '「我的」页联系工作室 · 点击拨号' },
  'studio.wechat': { group: '工作室信息（首页头图）', label: '微信号', where: '「我的」页联系工作室 · 点击复制' },
  'studio.email': { group: '工作室信息（首页头图）', label: '邮箱', where: '「我的」页联系工作室' },

  'home.section_featured': { group: '首页各区块标题', label: '精选客片 · 标题', where: '首页第二块，轮播图上方' },
  'home.section_packages': { group: '首页各区块标题', label: '拍摄套餐 · 标题', where: '首页第三块，横滑卡片上方' },
  'home.section_packages_hint': { group: '首页各区块标题', label: '拍摄套餐 · 副标题', where: '同上，标题右侧灰字' },
  'home.section_comic': { group: '首页各区块标题', label: '漫展计划 · 标题', where: '首页第四块' },
  'home.section_comic_hint': { group: '首页各区块标题', label: '漫展计划 · 副标题', where: '同上，标题右侧灰字' },
  'home.section_equipment': { group: '首页各区块标题', label: '我们的设备 · 标题', where: '首页第五块' },
  'home.section_equipment_hint': { group: '首页各区块标题', label: '我们的设备 · 底部提示', where: '设备四宫格下面那行' },
  'home.section_brands': { group: '首页各区块标题', label: '本站品牌 · 标题', where: '首页第六块' },
  'home.cta_book': { group: '首页各区块标题', label: '底部按钮 · 左', where: '首页最下面两个大按钮之一（去预约）' },
  'home.cta_contact': { group: '首页各区块标题', label: '底部按钮 · 右', where: '首页最下面两个大按钮之一（联系我们）' },

  // 真实 key 在库里的样子（有些历史库直接存 booking.tips）：一律隐藏，改去「营业与规则」
  'booking.tips_brief': {
    group: '其它',
    label: '（已移到「营业与规则」）预约页 · 须知摘要',
    where: '预约页费用下面那块',
    multiline: true,
    hidden: true,
  },
  'booking.tips': {
    group: '其它',
    label: '（已移到「营业与规则」）预约须知页 · 全文',
    where: '「我的 → 预约须知」整页正文',
    multiline: true,
    hidden: true,
  },
  // 这两条不在这里编辑：它们存在 settings.policies 里，归「营业与规则」tab。
  // 列在这里只会显示成空输入框（texts 表里没有这两个 key），改完也写不回 policies。
  'booking.tips_brief__moved': {
    group: '其它',
    label: '（已移到「营业与规则」）预约页 · 须知摘要',
    where: '预约页费用下面那块，一行一条',
    multiline: true,
    hidden: true,
  },
  'booking.tips__moved': {
    group: '其它',
    label: '（已移到「营业与规则」）预约须知页 · 全文',
    where: '「我的 → 预约须知」整页正文',
    multiline: true,
    hidden: true,
  },
}

export function metaOf(key: string): TextMeta {
  return TEXT_META[key] ?? { group: '其它', label: key, where: '未登记位置的文案' }
}
