--[[
Menu.lua —— 菜单动作的公共入口
Info.lua 里每个菜单项都指向一个薄薄的 Entry*.lua（LrC 要求菜单项 file 是独立脚本），
Entry*.lua 只做一件事：用 _PLUGIN.path 找到本插件目录，loadfile 本文件，调对应函数。
所有真正的网络/弹窗/写目录逻辑在 Bridge.lua 与 OrdersDialog.lua。
]]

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
      print('[QTNA] ' .. label .. ' 失败: ' .. tostring(err))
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
