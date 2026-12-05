--[[
Menu.lua —— 菜单动作的公共入口
Info.lua 里每个菜单项都指向一个薄薄的 Entry*.lua（LrC 要求菜单项 file 是独立脚本），
Entry*.lua 只做一件事：用 _PLUGIN.path 找到本插件目录，loadfile 本文件，调对应函数。
所有真正的网络/弹窗/写目录逻辑在 Bridge.lua 与 OrdersDialog.lua。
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


local LrDialogs = import 'LrDialogs'
local LrTasks = import 'LrTasks'

local dir = ...

local Bridge = assert(loadfile(dir .. '/Bridge.lua'))()
local Dialog = assert(loadfile(dir .. '/OrdersDialog.lua'))(dir, Bridge)

local Menu = {}

--- 在 async task 里跑：网络请求只能在 LrTasks 异步任务里调用（Lr 的硬性要求）
local function runInTask(label, fn)
  LrTasks.startAsyncTask(function()
    -- Lightroom 的 Lua 沙箱里没有 xpcall（线上报过 attempt to call global 'xpcall' (a nil value)）
    local ok, err = pcall(fn)
    if not ok then
      log('[QTNA] ' .. label .. ' 失败: ' .. tostring(err))
      LrDialogs.message(label, '插件内部出错了：\n' .. tostring(err) .. '\n\n先重启 Lightroom 再试；一直这样就把这行发给店主。', 'critical')
    end
  end, label)
end

function Menu.todayOrders()
  runInTask('今日订单', function()
    Dialog.runTodayOrders()
  end)
end

function Menu.createCollection()
  runInTask('从客户选图建收藏夹', function()
    Dialog.runCreateCollection()
  end)
end

function Menu.viewMessages()
  runInTask('查看客户意见', function()
    Dialog.runViewMessages()
  end)
end

return Menu
