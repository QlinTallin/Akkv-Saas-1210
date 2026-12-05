--[[
OrdersPanel.lua —— 常驻订单面板（LrDialogs.presentFloatingDialog，非模态、可拖动、可一直开着）

为什么是「关掉再开」而不是「原地换内容」：
LrView 的控件树在开窗时一次性求值，运行期不能替换 items。要换视图 / 刷新，只能
dialog:close() 之后立刻用新数据重新 presentFloatingDialog；窗口位置由 save_frame
记住，所以视觉上停在原位置（中间会闪一下，属正常）。

Lua 沙箱里的硬规矩（线上踩过）：
- 没有 print，没有 os 与 io 的成员，也没有 loadstring/dofile；本文件不需要日志就直接不打。
- 任何可能 yield 的调用（LrHttp / LrTasks.sleep / LrDialogs.present*）绝不能包在 pcall 里。
- pcall 只用于 import / loadfile / 纯计算（颜色、日期格式校验）。
]]

-- Menu.lua 传入：插件目录、Bridge、OrdersDialog
local dir, Bridge, Dialog = ...

local okBinding, LrBinding = pcall(import, 'LrBinding')
local LrDialogs = import 'LrDialogs'
local okContext, LrFunctionContext = pcall(import, 'LrFunctionContext')
local LrTasks = import 'LrTasks'
local LrView = import 'LrView'

local PANEL_TITLE = '两小只摄影 · 订单'
-- 记住窗口位置（写进插件自己的 settings，不是 catalog）
local PANEL_FRAME = 'qtna_orders_panel'
-- 一屏最多渲染多少行（后端/桥还会再夹到 100）
local MAX_ROWS = 40
local VIEW_LIMIT = 40

----------------------------------------------------------------------
-- 小工具（全部纯计算 / import，可以放心 pcall）
----------------------------------------------------------------------

local function todayISO()
  local ok, LrDate = pcall(import, 'LrDate')
  if not ok or LrDate == nil then return nil end
  local ok2, s = pcall(function()
    return LrDate.timeToUserFormat(LrDate.currentTime(), '%Y-%m-%d')
  end)
  if ok2 and type(s) == 'string' and #s >= 8 then return s end
  return nil
end

--- 'HH:MM'（不碰系统时间函数，用 LrDate）
local function nowHM()
  local ok, LrDate = pcall(import, 'LrDate')
  if not ok or LrDate == nil then return '' end
  local ok2, s = pcall(function()
    return LrDate.timeToUserFormat(LrDate.currentTime(), '%H:%M')
  end)
  if ok2 and type(s) == 'string' then return s end
  return ''
end

--- LrColor：拿不到就不着色，绝不让面板打不开
local function safeColor(name)
  local ok, LrColor = pcall(import, 'LrColor')
  if not ok or LrColor == nil then return nil end
  local ok2, c = pcall(LrColor, name)
  if ok2 then return c end
  return nil
end

local RED = safeColor('red')
local GRAY = safeColor('gray')

local function isValidDate(s)
  s = tostring(s or '')
  local y, m, d = string.match(s, '^(%d%d%d%d)%-(%d%d)%-(%d%d)$')
  if not y then return false end
  m = tonumber(m)
  d = tonumber(d)
  if m < 1 or m > 12 or d < 1 or d > 31 then return false end
  return true
end

local function viewLabel(state)
  if state.view == 'all' then return '全部订单' end
  if state.view == 'recent7' then return '近 7 天' end
  if state.view == 'date' then return tostring(state.date or '') end
  return '今天'
end

local function emptyText(state)
  if state.view == 'all' then return '还没有任何订单。' end
  if state.view == 'recent7' then return '近 7 天没有安排订单。' end
  if state.view == 'date' then return '这一天没有安排订单。' end
  return '今天没有安排订单。'
end

--- 状态行里的短错误（长版本在 Bridge.errorText，给警报框用）
local function shortError(errKind)
  if errKind == 'desktop_off' then return '桌面端没开：请先打开两小只摄影' end
  if errKind == 'timeout' then return '桌面端响应超时，等一下再刷新' end
  if errKind == 'not_logged_in' then return '桌面端没登录：请先在桌面端登录店主账号' end
  if errKind == 'bad_date' then return '日期格式不对，要写成 2026-12-05 这样' end
  if type(errKind) == 'string' and string.find(errKind, '^bridge_failed:') then
    local status = string.gsub(errKind, '^bridge_failed:', '')
    return '桌面端返回错误（HTTP ' .. status .. '），试着重启桌面端'
  end
  return '端口不通，试着重启桌面端'
end

--- 拉数据。成功 orders，失败 nil, errKind（'bad_date' 是本地校验，不请求）
local function loadOrders(state)
  if state.view == 'date' then
    if not isValidDate(state.date) then return nil, 'bad_date' end
    return Bridge.orders({ date = state.date, limit = VIEW_LIMIT })
  end
  local filter = 'today'
  if state.view == 'all' then
    filter = 'all'
  elseif state.view == 'recent7' then
    filter = 'recent7'
  end
  return Bridge.orders({ filter = filter, limit = VIEW_LIMIT })
end

----------------------------------------------------------------------
-- 控件
----------------------------------------------------------------------

--- 订单列表一屏最多渲染多少行（列表控件要滚动，这里给固定高度）
local function listArea(f, state, orders, err, request)
  if not orders then
    local title = '读取失败'
    if err == 'bad_date' then
      title = '日期格式不对，要写成 2026-12-05 这样。'
    else
      title = shortError(err)
    end
    return f:column{
      f:static_text{ title = title, text_color = RED, width_in_chars = 64 },
    }
  end

  if #orders == 0 then
    local col = {
      f:static_text{ title = emptyText(state), text_color = GRAY, width_in_chars = 64 },
    }
    if state.view ~= 'all' then
      col[#col + 1] = f:row{
        f:push_button{
          title = '看全部订单',
          action = function()
            request({ view = 'all', date = state.date })
          end,
        },
      }
    end
    return f:column(col)
  end

  local rows = {
    f:row{
      f:static_text{ title = '时间', width_in_chars = 17 },
      f:static_text{ title = '客户', width_in_chars = 14 },
      f:static_text{ title = '套系', width_in_chars = 14 },
      f:static_text{ title = '状态', width_in_chars = 12 },
      f:static_text{ title = '', width_in_chars = 8 },
    },
  }
  local visible = math.min(#orders, MAX_ROWS)
  for i = 1, visible do
    local o = orders[i]
    local btn = f:push_button{
      title = '看意见',
      action = function()
        -- showOrderBundle 里要 LrHttp（yield），只能扔进异步任务，且不能包 pcall
        LrTasks.startAsyncTask(function()
          Dialog.showOrderBundle(o.id)
        end)
      end,
    }
    rows[#rows + 1] = f:row{
      f:static_text{ title = ((o.date or '') .. ' ' .. (o.time or '')), width_in_chars = 17 },
      f:static_text{ title = (o.customer ~= '' and o.customer or '—'), width_in_chars = 14 },
      f:static_text{ title = (o.packageName ~= '' and o.packageName or '—'), width_in_chars = 14 },
      f:static_text{ title = '【' .. tostring(o.statusText or '') .. '】', width_in_chars = 12 },
      btn,
    }
  end
  if #orders > visible then
    rows[#rows + 1] = f:static_text{
      title = string.format('共 %d 单，面板最多显示 %d 单；更早的请到桌面端查看。', #orders, visible),
      text_color = GRAY,
      width_in_chars = 72,
    }
  end

  return f:scrolled_view{
    width = 760,
    height = 320,
    vertical_scroller = true,
    horizontal_scroller = false,
    f:column(rows),
  }
end

--- 整个面板的控件树
local function buildContents(f, props, bound, state, orders, err, act)
  -- 切视图 / 刷新 / 关窗：request 负责"记下目标并关窗"，act 负责真正执行
  local function request(nextState)
    if not act(nextState) then
      props.hint = '当前 Lightroom 版本拿不到面板句柄，没法切换视图；请关掉面板后从菜单重新打开。'
    end
  end

  local function tab(title, active, target)
    return f:push_button{
      title = (active and '● ' or '○ ') .. title,
      action = function()
        request(target)
      end,
    }
  end

  local views = {
    f:row{
      tab('今天', state.view == 'today', { view = 'today', date = state.date }),
      tab('全部', state.view == 'all', { view = 'all', date = state.date }),
      tab('近 7 天', state.view == 'recent7', { view = 'recent7', date = state.date }),
      tab('选日期…', state.view == 'date', { view = 'date', date = state.date }),
      f:push_button{
        title = '刷新',
        action = function()
          -- 同视图刷新=重开一次，顺便刷新状态行时间
          request(state)
        end,
      },
      f:push_button{
        title = '关闭',
        action = function()
          act(nil)
        end,
      },
    },
  }

  -- 「选日期」视图才显示日期输入行（LrView 不能动态插入控件，所以切到该视图才建）
  if state.view == 'date' then
    local dateRow = f:row{
      f:static_text{ title = '日期（YYYY-MM-DD）', width_in_chars = 18 },
    }
    if bound then
      dateRow[#dateRow + 1] = f:edit_field{ value = LrView.bind('dateText'), width_in_chars = 12, immediate = true }
    else
      -- 拿不到 function context（极老版本）时没有 binding，退化成只读文本
      dateRow[#dateRow + 1] = f:static_text{ title = tostring(state.date or todayISO() or ''), width_in_chars = 12 }
    end
    dateRow[#dateRow + 1] = f:push_button{
      title = '查询',
      action = function()
        local text = (bound and props.dateText) or state.date
        if isValidDate(text) then
          request({ view = 'date', date = text })
        else
          -- 解析失败只在面板里给红字，不弹错误框
          props.hint = '日期格式不对，要写成 2026-12-05 这样。'
        end
      end,
    }
    views[#views + 1] = dateRow
  end
  if bound then
    views[#views + 1] = f:static_text{ title = LrView.bind('hint'), text_color = RED, width_in_chars = 64 }
  else
    views[#views + 1] = f:static_text{ title = tostring(props.hint or ''), text_color = RED, width_in_chars = 64 }
  end

  views[#views + 1] = f:separator{}

  -- 统计行
  local countTitle
  if not orders then
    countTitle = (err == 'bad_date') and '日期无效' or '读取失败'
  else
    countTitle = string.format('%s · 共 %d 单（数据来自桌面端）', viewLabel(state), #orders)
  end
  views[#views + 1] = f:static_text{ title = countTitle, width_in_chars = 72 }

  -- 列表区
  views[#views + 1] = listArea(f, state, orders, err, request)

  views[#views + 1] = f:separator{}

  -- 状态行：随每次拉取更新（已连接端口 / 具体错误）
  local statusTitle
  if not orders then
    statusTitle = shortError(err)
  else
    statusTitle = string.format('已连接 127.0.0.1:%s · %s 刷新', tostring(Bridge.port or '?'), nowHM())
  end
  views[#views + 1] = f:static_text{ title = statusTitle, text_color = GRAY, width_in_chars = 64 }

  local root = {
    width = 780,
    f:column(views),
  }
  if bound then
    -- binding 必须在视图树里指定 bind_to_object，LrView.bind 才知道去哪个表取值
    root.bind_to_object = props
  end
  return f:column(root)
end

----------------------------------------------------------------------
-- 主循环：开窗 → 等它被关 → 若关掉是为了切视图/刷新，就带新状态重开
----------------------------------------------------------------------

--- 面板已经开着吗（同一 Lua 状态内防叠窗；再次点菜单=把旧窗提到前面）
local function existingHandle()
  if not rawget(_G, 'QTNA_PANEL_OPEN') then return nil end
  local h = rawget(_G, 'QTNA_PANEL_HANDLE')
  if h and h.toFront then return h end
  return nil
end

local function runLoop(context, initialView)
  local state = { view = initialView or 'today' }
  local pending = nil
  local closeFn = nil

  -- 返回 true 表示"已安排重开"；false 表示拿不到 close 句柄（老版本退化）
  local function act(nextState)
    if not closeFn then return false end
    pending = nextState
    -- 先放开"面板开着"的标记：关窗和重开之间如果用户又点菜单，
    -- 那边会看到"没开"而走正常打开流程，不会对已销毁的句柄调 toFront。
    _G.QTNA_PANEL_OPEN = false
    _G.QTNA_PANEL_HANDLE = nil
    -- 关掉 = presentFloatingDialog 返回；循环下一轮用新状态重开
    closeFn()
    return true
  end

  while true do
    local orders, err = loadOrders(state)

    local props, bound
    if okBinding and LrBinding and context then
      local okProps, t = pcall(LrBinding.makePropertyTable, context)
      if okProps and type(t) == 'table' then
        props = t
        bound = true
      end
    end
    if not props then
      props = {}
      bound = false
    end
    if props.dateText == nil then
      props.dateText = state.date or todayISO() or ''
    end
    if props.hint == nil then props.hint = '' end

    local f = LrView.osFactory()
    local contents = buildContents(f, props, bound, state, orders, err, act)

    closeFn = nil
    LrDialogs.presentFloatingDialog(_PLUGIN, {
      title = PANEL_TITLE,
      contents = contents,
      -- 用了 bindings（日期输入框），必须 true；同时会阻塞到窗口关闭
      blockTask = true,
      save_frame = PANEL_FRAME,
      onShow = function(handle)
        closeFn = (handle and handle.close) or nil
        _G.QTNA_PANEL_HANDLE = handle
        _G.QTNA_PANEL_OPEN = true
      end,
      -- 用户点 X / 我们调 close 都会走到这里：先放开"面板开着"的标记
      windowWillClose = function()
        _G.QTNA_PANEL_OPEN = false
        _G.QTNA_PANEL_HANDLE = nil
      end,
    })

    -- presentFloatingDialog 返回 = 窗口已经关了（X 关 / 我们调的 close() 都算）。
    -- 这里再兜一次标记，避免 windowWillClose 在某些版本不触发时状态残留。
    _G.QTNA_PANEL_OPEN = false
    _G.QTNA_PANEL_HANDLE = nil

    if pending == nil then
      break
    end
    state = pending
    pending = nil
    -- 关窗和开窗之间留一帧，避免在窗口销毁的同一帧里再建窗（会闪/偶发失败）
    LrTasks.sleep(0.05)
  end
end

----------------------------------------------------------------------
-- 对外入口
----------------------------------------------------------------------

local Panel = {}

--- 打开订单面板。view: 'today'（默认）| 'all' | 'recent7'
function Panel.run(view)
  if not LrDialogs.presentFloatingDialog or not _PLUGIN then
    -- 老版本 LrC 没有浮动面板 API（或插件对象拿不到）：退回原来的一次性弹窗（今日订单）
    Dialog.runTodayOrders()
    return
  end

  local h = existingHandle()
  if h then
    -- 已经开着：提到最前面，不叠第二个窗口。句柄可能已失效（旧窗刚关），
    -- toFront 失败就当没开，继续往下走正常打开流程。
    if pcall(h.toFront, h) then return end
    _G.QTNA_PANEL_OPEN = false
    _G.QTNA_PANEL_HANDLE = nil
  end

  if okContext and LrFunctionContext and LrFunctionContext.postAsyncTaskWithContext then
    -- 有 function context 才能建 property table（日期输入框要靠 binding）
    LrFunctionContext.postAsyncTaskWithContext('qtna-orders-panel', function(context)
      runLoop(context, view)
      _G.QTNA_PANEL_OPEN = false
    end)
  else
    LrTasks.startAsyncTask(function()
      runLoop(nil, view)
      _G.QTNA_PANEL_OPEN = false
    end)
  end
end

return Panel
