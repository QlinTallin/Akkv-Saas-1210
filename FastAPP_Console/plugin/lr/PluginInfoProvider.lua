--[[
PluginInfoProvider.lua —— 插件管理器里「两小只摄影」的说明页
只放静态说明 + 一个「检测桌面端」按钮（按钮在异步任务里 ping 桥，不阻塞界面）。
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

local function loadBridge()
  local dir = (_PLUGIN and _PLUGIN.path) or '.'
  local ok, chunk = pcall(loadfile, dir .. '/Bridge.lua')
  if not ok or not chunk then
    return nil
  end
  local ok2, bridge = pcall(chunk)
  if ok2 then
    return bridge
  end
  return nil
end

function provider.sectionsForTopOfDialog(f, propertyTable)
  local statusText = f:static_text{ title = '点右边「检测桌面端」看看连通性' }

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

  return {
    {
      title = '两小只摄影 · LrC 插件（0.6.0）',
      f:row{
        f:static_text{ title = '桌面端', width_in_chars = 8 },
        statusText,
        checkButton,
      },
      f:static_text{
        title = '插件只和本机 127.0.0.1 的桌面端通信（自动扫端口 17321–17329），不直接连服务器；网络、登录、重试都在桌面端做。',
        width_in_chars = 72,
      },
      f:static_text{
        title = '功能：帮助 > 插件额外功能 > 今日订单… / 从客户选图建收藏夹…；文件 > 插件额外功能 > 查看客户意见…',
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
