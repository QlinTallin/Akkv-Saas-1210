--[[
PluginInfoProvider.lua —— 插件管理器里「两小只摄影」的说明页

放静态说明 + 三样活的东西：
  1. 桌面端连通状态（异步 ping 桥，不阻塞界面）
  2. 今日订单摘要（今日 N 单 · 最近一单 客户·时间）—— 面板被关掉时这里也一直有一行
  3. 「打开订单面板」按钮（常驻浮动窗口，见 OrdersPanel.lua）

注意：LrC 的 SDK 只能把这块放进「插件管理器」的插件页，没有公开 API 往图库右侧
面板加自定义内容；所以所谓"常驻"是：订单面板可一直开着 + 这里有一行摘要可点开。
]]

-- LrC 的 Lua 沙箱没有 print（线上报过 attempt to call global 'print' (a nil value)）。
-- 统一用这个 shim 写日志：优先 LrLogger（写进 LrC 日志文件），任何一步失败都静默，绝不抛错。
local function log(msg)
  local ok, LrLogger = pcall(import, 'LrLogger')
  if not ok or LrLogger == nil then return end
  local ok2, logger = pcall(LrLogger, 'QTNA')
  if not ok2 or logger == nil then return end
  pcall(function() logger:enable('logfile') end)
  if logger.trace then pcall(function() logger:trace(tostring(msg)) end)
  elseif logger.info then pcall(function() logger:info(tostring(msg)) end) end
end


local LrTasks = import 'LrTasks'
local LrView = import 'LrView'

local provider = {}

local function pluginDir()
  return (_PLUGIN and _PLUGIN.path) or '.'
end

--- 加载插件目录里的模块。loadfile 是纯调用，可以 pcall（但绝不能 pcall 之后的网络/弹窗）。
local function loadModule(name, ...)
  local ok, chunk = pcall(loadfile, pluginDir() .. '/' .. name)
  if not ok or not chunk then return nil end
  local ok2, module = pcall(chunk, ...)
  if ok2 then return module end
  return nil
end

local function loadBridge()
  return loadModule('Bridge.lua')
end

--- 打开常驻订单面板（本函数跑在异步任务里）
local function openPanel()
  local Bridge = loadBridge()
  if not Bridge then
    log('[QTNA] 插件文件不完整：找不到 Bridge.lua')
    return
  end
  local Dialog = loadModule('OrdersDialog.lua', pluginDir(), Bridge)
  if not Dialog then
    log('[QTNA] 插件文件不完整：找不到 OrdersDialog.lua')
    return
  end
  local Panel = loadModule('OrdersPanel.lua', pluginDir(), Bridge, Dialog)
  if not Panel then
    log('[QTNA] 插件文件不完整：找不到 OrdersPanel.lua')
    return
  end
  Panel.run('today')
end

function provider.sectionsForTopOfDialog(f, propertyTable)
  local statusText = f:static_text{ title = '正在检测桌面端…', width_in_chars = 30 }
  local todayText = f:static_text{ title = '正在读取今日订单…', width_in_chars = 40 }

  local checkButton = f:push_button{
    title = '检测桌面端',
    action = function()
      LrTasks.startAsyncTask(function()
        local Bridge = loadBridge()
        if not Bridge then
          statusText.title = '插件文件不完整：找不到 Bridge.lua'
          return
        end
        local port = Bridge.discover(true)
        if port then
          statusText.title = string.format('已连接 127.0.0.1:%d（桌面桥在跑）', port)
          log(string.format('[QTNA] ping 成功，桥端口 %d', port))
        else
          statusText.title = '没连上：请先打开并登录「两小只摄影」桌面端'
          log('[QTNA] ping 失败：17321-17329 都不通')
        end
      end)
    end,
  }

  local openButton = f:push_button{
    title = '打开订单面板',
    action = function()
      LrTasks.startAsyncTask(function()
        openPanel()
      end)
    end,
  }

  -- 建页面时顺手拉一次：连通状态 + 今日摘要（异步，网络失败也只是改文字）
  LrTasks.startAsyncTask(function()
    local Bridge = loadBridge()
    if not Bridge then
      statusText.title = '插件文件不完整：找不到 Bridge.lua'
      todayText.title = '—'
      return
    end

    local port = Bridge.discover()
    if port then
      statusText.title = string.format('已连接 127.0.0.1:%d', port)
    else
      statusText.title = '桌面端没开：请先打开两小只摄影'
    end

    local orders, err = Bridge.orders({ filter = 'today', limit = 5 })
    if not orders then
      if err == 'not_logged_in' then
        todayText.title = '桌面端还没登录店主账号'
      else
        todayText.title = '读不到今日订单（' .. tostring(err) .. '）'
      end
      return
    end
    if #orders == 0 then
      todayText.title = '今日 0 单'
      return
    end
    -- 后端按拍摄日期倒序、同一天按时段正序；最后一条就是今天最晚的一单
    local last = orders[#orders]
    todayText.title = string.format(
      '今日 %d 单 · 最近一单 %s %s',
      #orders,
      (last.customer ~= '' and last.customer or '—'),
      (last.time or '')
    )
  end)

  return {
    {
      title = '两小只摄影 · LrC 插件（0.6.4）',
      f:row{
        f:static_text{ title = '桌面端', width_in_chars = 8 },
        statusText,
        checkButton,
      },
      f:row{
        f:static_text{ title = '今日', width_in_chars = 8 },
        todayText,
        openButton,
      },
      f:static_text{
        title = '插件只和本机 127.0.0.1 的桌面端通信（自动扫端口 17321–17329），不直接连服务器；网络、登录、重试都在桌面端做。',
        width_in_chars = 72,
      },
      f:static_text{
        title = '功能：帮助 > 插件额外功能 > 今日订单…（常驻面板，可切 今天/全部/近 7 天/选日期）、从客户选图建收藏夹…；文件 > 插件额外功能 > 查看客户意见…',
        width_in_chars = 72,
      },
      f:static_text{
        title = '红线：不要在软件外改名、移动或删除照片。插件按文件名匹配客户选图，改了名就匹配不到，我们不负责。',
        width_in_chars = 72,
      },
    },
  }
end

return provider
