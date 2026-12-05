--[[
OrdersDialog.lua —— 插件的三个动作：
  1. runTodayOrders()      今日订单列表 → 点「看意见」看客户的选图意见
  2. runViewMessages()     直接选一单看客户意见（文件 > 插件额外功能）
  3. runCreateCollection() 从客户选图建收藏夹（先预览命中，再写入）

所有网络走 Bridge.lua；所有写目录/写关键词都在 LrCatalog 的写门内。
Lua 沙箱没有 JSON 库，本文件不解析 JSON，只吃桌面端给的 key\tvalue 行协议。
]]

-- LrC 的 Lua 沙箱没有 print（线上报过 attempt to call global 'print' (a nil value)）。
-- 统一用这个 shim 写日志：优先 LrLogger（写进 LrC 日志文件），任何一步失败都静默，绝不抛错。
-- 同理，LrC 沙箱不保证有时间函数；用 LrDate 取"今天"，全流程 pcall 兜底。
local function todayISO()
  local ok, LrDate = pcall(import, 'LrDate')
  if not ok or LrDate == nil then return nil end
  local ok2, s = pcall(function()
    return LrDate.timeToUserFormat(LrDate.currentTime(), '%Y-%m-%d')
  end)
  if ok2 and type(s) == 'string' and #s >= 8 then return s end
  return nil
end

local function log(msg)
  local ok, LrLogger = pcall(import, 'LrLogger')
  if not ok or LrLogger == nil then return end
  local ok2, logger = pcall(LrLogger, 'QTNA')
  if not ok2 or logger == nil then return end
  pcall(function() logger:enable('logfile') end)
  if logger.trace then pcall(function() logger:trace(tostring(msg)) end)
  elseif logger.info then pcall(function() logger:info(tostring(msg)) end) end
end


local LrApplication = import 'LrApplication'
local LrDialogs = import 'LrDialogs'
local LrPathUtils = import 'LrPathUtils'
local LrView = import 'LrView'

-- Menu.lua 传入插件目录与 Bridge 实例
local dir, Bridge = ...

local Dialog = {}

local MAX_ORDER_ROWS = 14
local MAX_PREVIEW_NAMES = 30

-- 把 'YYYY-MM-DD HH:MM:SS' / ISO 时间裁成 'MM-DD HH:MM'
local function fmtTime(s)
  s = tostring(s or '')
  local mmdd, hhmm = string.match(s, '^%d%d%d%d%-(%d%d%-%d%d)[T ](%d%d:%d%d)')
  if mmdd then
    return mmdd .. ' ' .. hhmm
  end
  return s
end

local function warn(title, errKind)
  LrDialogs.message(title, Bridge.errorText(errKind), 'warning')
end

local function senderLabel(sender)
  local s = tostring(sender or '')
  if s == 'customer' then return '客户' end
  if s == 'merchant' or s == 'admin' or s == 'studio' or s == 'photographer' then return '工作室' end
  if s == '' then return '—' end
  return s
end

local function orderTitle(o)
  o = o or {}
  local orderNo = o.orderNo ~= '' and o.orderNo or o.id
  local customer = o.customer ~= '' and o.customer or '（未填客户名）'
  return string.format('订单 %s · %s · %s', orderNo, customer, o.statusText or '')
end

------------------------------------------------------------------------
-- 订单列表（今日订单 / 选一单看意见 共用）：返回被点「看意见」的订单 id
------------------------------------------------------------------------

local function pickOrder(orders, title, tip)
  local f = LrView.osFactory()
  local rows = {
    f:static_text{ title = tip, width_in_chars = 72 },
    f:row{
      f:static_text{ title = '客户', width_in_chars = 12 },
      f:static_text{ title = '订单号', width_in_chars = 14 },
      f:static_text{ title = '状态', width_in_chars = 10 },
      f:static_text{ title = '套系', width_in_chars = 14 },
      f:static_text{ title = '时间', width_in_chars = 18 },
      f:static_text{ title = '', width_in_chars = 8 },
    },
  }
  local visible = math.min(#orders, MAX_ORDER_ROWS)
  for i = 1, visible do
    local o = orders[i]
    local btn
    btn = f:push_button{
      title = '看意见',
      action = function()
        LrDialogs.stopModalWithResult(btn, 'order:' .. tostring(o.id))
      end,
    }
    rows[#rows + 1] = f:row{
      f:static_text{ title = o.customer ~= '' and o.customer or '—', width_in_chars = 12 },
      f:static_text{ title = o.orderNo ~= '' and o.orderNo or o.id, width_in_chars = 14 },
      f:static_text{ title = o.statusText or '', width_in_chars = 10 },
      f:static_text{ title = o.packageName ~= '' and o.packageName or '—', width_in_chars = 14 },
      f:static_text{ title = (o.date or '') .. ' ' .. (o.time or ''), width_in_chars = 18 },
      btn,
    }
  end
  if #orders > visible then
    rows[#rows + 1] = f:static_text{
      title = string.format('共 %d 单，只显示前 %d 单；其余请让店主在桌面端查看。', #orders, visible),
      width_in_chars = 72,
    }
  end

  local result = LrDialogs.presentModalDialog{
    title = title,
    resizable = 'vertically',
    contents = f:column(rows),
    actionVerb = '< exclude >',
    cancelVerb = '关闭',
  }
  if type(result) == 'string' then
    return string.match(result, '^order:(.+)$')
  end
  return nil
end

--- 一单的客户意见 + 已选/文件概况（第二个弹窗，避免嵌套 modal）
local function showOrderBundle(orderId)
  local bundle, err = Bridge.orderBundle(orderId)
  if not bundle then
    return warn('连不上桌面端', err)
  end
  local o = bundle.order or {}
  local f = LrView.osFactory()
  local rows = {
    f:static_text{ title = orderTitle(o), width_in_chars = 72 },
    f:static_text{
      title = string.format(
        '套系：%s    拍摄：%s %s',
        o.packageName ~= '' and o.packageName or '—',
        o.date or '—',
        o.time or ''
      ),
      width_in_chars = 72,
    },
    f:static_text{
      title = string.format('客户已选 %d 张 · 交付文件 %d 个', #bundle.picks, #bundle.files),
      width_in_chars = 72,
    },
  }
  if #bundle.messages == 0 then
    rows[#rows + 1] = f:static_text{ title = '客户还没有留下意见。', width_in_chars = 72 }
  else
    rows[#rows + 1] = f:static_text{
      title = string.format('客户意见（最近 %d 条，从旧到新）：', #bundle.messages),
      width_in_chars = 72,
    }
    for i, m in ipairs(bundle.messages) do
      rows[#rows + 1] = f:static_text{
        title = string.format('%d. [%s] %s：%s', i, fmtTime(m.createdAt), senderLabel(m.sender), tostring(m.body or '')),
        width_in_chars = 72,
      }
    end
  end
  LrDialogs.presentModalDialog{
    title = '客户意见 · ' .. tostring(o.orderNo ~= '' and o.orderNo or o.id),
    resizable = 'vertically',
    contents = f:column(rows),
    actionVerb = '< exclude >',
    cancelVerb = '关闭',
  }
end

-- 常驻面板（OrdersPanel.lua）复用同一个意见弹窗
Dialog.showOrderBundle = showOrderBundle

------------------------------------------------------------------------
-- 1) 今日订单（帮助 > 插件额外功能）
------------------------------------------------------------------------

function Dialog.runTodayOrders()
  local today = todayISO()
  local orders, err = Bridge.orders(today)
  if not orders then
    return warn('连不上桌面端', err)
  end
  if #orders == 0 then
    LrDialogs.message('今日订单', '今天（' .. today .. '）没有安排订单。\n\n（数据来自桌面端，桌面端没开店也看不到单。）', 'info')
    return
  end
  local orderId = pickOrder(orders, '今日订单 · ' .. today .. '（' .. #orders .. ' 单）', '点右边「看意见」查看该单的客户选图意见。')
  if orderId then
    showOrderBundle(orderId)
  end
end

------------------------------------------------------------------------
-- 2) 查看客户意见（文件 > 插件额外功能）
------------------------------------------------------------------------

function Dialog.runViewMessages()
  local orders, err = Bridge.orders(todayISO())
  if not orders then
    return warn('连不上桌面端', err)
  end
  if #orders == 0 then
    LrDialogs.message('客户意见', '今天没有安排订单，所以没有可看的选图意见。', 'info')
    return
  end
  local orderId = pickOrder(orders, '客户意见 · 选一单', '点右边「看意见」查看该单的客户意见。')
  if orderId then
    showOrderBundle(orderId)
  end
end

------------------------------------------------------------------------
-- 3) 从客户选图建收藏夹
------------------------------------------------------------------------

--- 归一化文件名：去目录前缀、小写、去扩展名
local function normName(name)
  local n = tostring(name or '')
  n = string.match(n, '[^/\\]+$') or n
  n = string.lower(n)
  n = string.gsub(n, '%.%w+$', '') -- 去掉最后一个扩展名
  return n
end

--- 在候选照片里找命中客户已选的照片（大小写不敏感、忽略扩展名差异）
local function matchPhotos(photos, picks)
  local want = {}
  for _, name in ipairs(picks) do
    local key = normName(name)
    if key ~= '' then
      want[key] = true
    end
  end
  local matched, matchedNames = {}, {}
  for _, photo in ipairs(photos) do
    local path = photo:getRawMetadata('path')
    if path then
      local leaf = LrPathUtils.leafName(path)
      if want[normName(leaf)] then
        matched[#matched + 1] = photo
        matchedNames[#matchedNames + 1] = leaf
      end
    end
  end
  return matched, matchedNames
end

--- 先给预览（dry-run），用户点「写入收藏夹」才真的改目录
local function previewAndMaybeWrite(catalog, bundle, matched, matchedNames, photosCount, scopeLabel, picksCount)
  local f = LrView.osFactory()
  local rows = {
    f:static_text{ title = orderTitle(bundle.order), width_in_chars = 72 },
    f:static_text{
      title = string.format(
        '客户已选 %d 张  ·  候选照片 %d 张（%s）  ·  命中 %d 张  ·  未命中 %d 张',
        picksCount, photosCount, scopeLabel, #matched, picksCount - #matched
      ),
      width_in_chars = 72,
    },
  }
  if #matched == 0 then
    rows[#rows + 1] = f:static_text{
      title = '没有命中任何照片。\n\n可能原因：客户选的文件还没导出/导入到当前目录；或者文件名被改过（插件按文件名匹配，不认改名）。\n确认后重试，或让店主在桌面端检查。',
      width_in_chars = 72,
    }
  else
    rows[#rows + 1] = f:static_text{
      title = '命中文件名（最多列前 ' .. MAX_PREVIEW_NAMES .. ' 个；同名多张会全部命中）：',
      width_in_chars = 72,
    }
    for i = 1, math.min(#matchedNames, MAX_PREVIEW_NAMES) do
      rows[#rows + 1] = f:static_text{ title = '  ' .. i .. '. ' .. matchedNames[i], width_in_chars = 72 }
    end
    if #matchedNames > MAX_PREVIEW_NAMES then
      rows[#rows + 1] = f:static_text{
        title = string.format('  …… 还有 %d 张未列出', #matchedNames - MAX_PREVIEW_NAMES),
        width_in_chars = 72,
      }
    end
    rows[#rows + 1] = f:static_text{
      title = '点「写入收藏夹」会：新建收藏夹「'
        .. tostring((bundle.order or {}).orderNo or (bundle.order or {}).id)
        .. '-客户已选」、把命中照片加进去、加关键词「客户已选」并打 5 星。点「取消」什么都不改。',
      width_in_chars = 72,
    }
  end
  local writeButton
  writeButton = f:push_button{
    title = '写入收藏夹',
    enabled = #matched > 0,
    action = function()
      LrDialogs.stopModalWithResult(writeButton, 'write')
    end,
  }
  rows[#rows + 1] = f:row{ writeButton }

  local result = LrDialogs.presentModalDialog{
    title = '从客户选图建收藏夹 · 预览（还没写入）',
    resizable = 'vertically',
    contents = f:column(rows),
    actionVerb = '< exclude >',
    cancelVerb = '取消',
  }
  if result ~= 'write' or #matched == 0 then
    log('[QTNA] dry-run 结束：没有写入')
    return
  end

  local orderNo = (bundle.order or {}).orderNo
  if orderNo == '' or orderNo == nil then
    orderNo = (bundle.order or {}).id
  end
  local collectionName = tostring(orderNo) .. '-客户已选'
  local collection
  catalog:withWriteAccessDo('创建收藏夹：' .. collectionName, function()
    -- canReturnPrior=true：收藏夹已存在就直接复用
    collection = catalog:createCollection(collectionName, nil, true)
  end)
  if not collection then
    LrDialogs.message('创建收藏夹失败', '没能创建收藏夹「' .. collectionName .. '」。\n\n请确认当前目录可写，然后重试。', 'critical')
    return
  end

  catalog:withWriteAccessDo('加入客户已选照片', function()
    collection:addPhotos(matched)
    local keyword = catalog:createKeyword('客户已选', nil, nil, true)
    for _, photo in ipairs(matched) do
      if keyword then
        photo:addKeyword(keyword)
      end
      photo:setRawMetadata('rating', 5)
    end
  end)

  log(string.format('[QTNA] 已写入收藏夹「%s」%d 张', collectionName, #matched))
  LrDialogs.message(
    '完成',
    string.format(
      '已写入收藏夹「%s」，共 %d 张照片（已加关键词「客户已选」并打 5 星）。\n\n收藏夹在左侧「收藏夹」面板；没看到就展开「收藏夹」或搜「客户已选」。',
      collectionName, #matched
    ),
    'info'
  )
end

function Dialog.runCreateCollection()
  local catalog = LrApplication.activeCatalog()
  local orders, err = Bridge.orders(todayISO())
  if not orders then
    return warn('连不上桌面端', err)
  end
  if #orders == 0 then
    LrDialogs.message(
      '从客户选图建收藏夹',
      '今天没有安排订单。\n\n这个功能按「今日订单」取单；如果客户选的是别的日期的单，让店主把拍摄日期改成今天后重试。',
      'info'
    )
    return
  end
  local orderId = pickOrder(orders, '从客户选图建收藏夹 · 先选单', '选一单后先预览「命中几张」，再决定是否写入。')
  if not orderId then
    return
  end

  local bundle, berr = Bridge.orderBundle(orderId)
  if not bundle then
    return warn('连不上桌面端', berr)
  end
  local picks = bundle.picks
  if #picks == 0 then
    LrDialogs.message(
      '从客户选图建收藏夹',
      '这单客户还没有选图。\n\n等客户在小程序/H5 里选完，再回 Lightroom 点这个菜单。',
      'info'
    )
    return
  end

  -- 候选照片：优先当前选中的照片/来源；为空则用整个目录兜底
  local photos = catalog:getTargetPhotos()
  local scopeLabel = '当前选中/来源'
  if #photos == 0 then
    photos = catalog:getAllPhotos()
    scopeLabel = '整个目录（当前来源没有照片）'
  end

  local matched, matchedNames = matchPhotos(photos, picks)
  log(string.format(
    '[QTNA] dry-run 客户已选=%d 候选照片=%d(%s) 命中=%d 未命中=%d',
    #picks, #photos, scopeLabel, #matched, #picks - #matched
  ))

  previewAndMaybeWrite(catalog, bundle, matched, matchedNames, #photos, scopeLabel, #picks)
end

return Dialog
