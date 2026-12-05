--[[
Menu.lua —— 菜单动作的公共入口
Info.lua 里每个菜单项都指向一个薄薄的 Entry*.lua（LrC 要求菜单项 file 是独立脚本），
Entry*.lua 只做一件事：用 _PLUGIN.path 找到本插件目录，loadfile 本文件，调对应函数。
所有真正的网络/弹窗/写目录逻辑在 Bridge.lua、OrdersDialog.lua 与 OrdersPanel.lua。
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
local Panel = assert(loadfile(dir .. '/OrdersPanel.lua'))(dir, Bridge, Dialog)

local Menu = {}

--- 在 async task 里跑：网络请求只能在 LrTasks 异步任务里调用（Lr 的硬性要求）
local function runInTask(label, fn)
  LrTasks.startAsyncTask(function()
    -- 关键：LrC 禁止在 C 函数（pcall 就是 C 函数）里 yield，而 LrHttp 会 yield。
    -- 线上报过 "Yielding is not allowed within a C or metamethod call"，就是 pcall(fn) 造成的。
    -- 所以这里绝不能再包 pcall：让错误直接抛给 Lightroom 自己的错误提示。
    log('[QTNA] ' .. tostring(label) .. ' 开始')
    fn()
  end, label)
end

function Menu.todayOrders()
  runInTask('订单面板', function()
    -- 常驻面板：非模态浮窗，自己的任务里循环（关掉重开切视图）
    Panel.run('today')
  end)
end

--- 供 PluginInfoProvider 右侧摘要里的「打开订单面板」按钮直接调用（调用方负责起异步任务）
function Menu.openPanel(view)
  Panel.run(view or 'today')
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
