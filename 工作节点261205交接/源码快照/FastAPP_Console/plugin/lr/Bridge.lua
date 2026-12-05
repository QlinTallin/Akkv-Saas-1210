--[[
Bridge.lua —— 桌面端本地桥的 HTTP 封装 + 端口发现

架构约定（别改）：
- 插件是薄的。网络、鉴权、重试、文件校验全在桌面端（Tauri）里做。
- 插件只跟 127.0.0.1 说话：桌面端在 17321~17329 里挑一个能用的端口起桥，
  所以这里从 17321 开始逐个 ping，谁先答应就用谁（不读文件、不查注册表）。
- 响应有两种：默认 JSON（插件不用），?format=lines 是给 Lua 的纯文本行协议
  （LrC 的 Lua 沙箱里没有 JSON 库，本项目明确不在 Lua 里手写 JSON parser）。

行协议（由桌面端 / 后端 src/lib/plugin.ts 生成）：
    qtna-lines<TAB>1
    order<TAB>订单id<TAB>订单号<TAB>客户<TAB>状态中文<TAB>套系<TAB>日期<TAB>时段<TAB>摄影师
    msg<TAB>时间<TAB>阶段<TAB>谁说的<TAB>正文
    file<TAB>原始文件名<TAB>kind<TAB>url
    pick<TAB>客户选中的文件名
    count<TAB>类型<TAB>条数
    end

本文件只做：发现端口 → GET → 按 TAB 切成记录 → 返回结构化 table。
不弹窗、不写目录，这些都归 OrdersDialog.lua。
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


local LrHttp = import 'LrHttp'

local Bridge = {
  PORT_FIRST = 17321,
  PORT_LAST = 17329,
  -- 只用于日志/错误提示，真正版本以桌面端 /plugin/ping 返回的为准
  PLUGIN_VERSION = '0.6.6',
  port = nil,
}

local TAB = '\t'

-- 0.6.6：带上客户端标识，桌面端据此在工作台徽标上区分 PS / LR。
-- 旧版桌面端不认这个头也不影响（只用来显示，不参与鉴权）。
local CLIENT_HEADERS = { ['X-Qtna-Client'] = 'lr' }

--- 行协议里空字段写成 '-'；展示层统一当空串（"-" 不是合法客户名/文件名）。
local function nv(s)
  if s == nil or s == '-' then return '' end
  return s
end

--- 单行按 TAB 切开（不用 gmatch，避免连续 TAB 时丢空字段）
local function splitTabs(line)
  local fields = {}
  local pos = 1
  while true do
    local s, e = string.find(line, TAB, pos, true)
    if not s then
      fields[#fields + 1] = string.sub(line, pos)
      break
    end
    fields[#fields + 1] = string.sub(line, pos, s - 1)
    pos = e + 1
  end
  return fields
end

--- LrHttp 的错误码 → 给用户看的归类
local function classify(errorCode)
  if errorCode == 'cannotConnectToHost' or errorCode == 'cannotFindHost' or errorCode == 'badURL' then
    return 'desktop_off'
  elseif errorCode == 'timedOut' or errorCode == 'resourceUnavailable' or errorCode == 'networkConnectionLost' then
    return 'timeout'
  end
  return 'http_error'
end

--- ping 一个端口。返回 true 表示桌面桥在。
function Bridge.ping(port, timeout)
  local url = string.format('http://127.0.0.1:%d/plugin/ping', port)
  local body, headers = LrHttp.get(url, CLIENT_HEADERS, timeout or 0.6)
  if type(body) == 'string' and string.find(body, '"ok"%s*:%s*true') then
    return true
  end
  local code = headers and headers.error and headers.error.errorCode or nil
  return false, classify(code)
end

--- 端口发现。默认复用上次找到的端口；force=true 强制重新扫。
function Bridge.discover(force)
  if Bridge.port and not force then
    return Bridge.port
  end
  for port = Bridge.PORT_FIRST, Bridge.PORT_LAST do
    if Bridge.ping(port, 0.6) then
      Bridge.port = port
      return port
    end
  end
  return nil
end

--- GET 一个插件路径。成功返回 body；失败返回 nil, errKind。
--- errKind: 'desktop_off' | 'timeout' | 'http_error' | 'not_logged_in' | 'bridge_failed'
function Bridge.request(path, timeout)
  local port = Bridge.discover()
  if not port then
    return nil, 'desktop_off'
  end
  local url = string.format('http://127.0.0.1:%d%s', port, path)
  local body, headers = LrHttp.get(url, CLIENT_HEADERS, timeout or 10)
  if type(body) ~= 'string' then
    -- 端口在但请求失败：多半是桌面端刚重启/桥在换端口，清掉缓存下次重扫
    Bridge.port = nil
    local code = headers and headers.error and headers.error.errorCode or nil
    return nil, classify(code)
  end
  local status = headers and headers.status or 200
  if status == 401 then
    -- 桌面端还没登录，桥拿不到 admin token
    return nil, 'not_logged_in'
  end
  if status ~= 200 then
    return nil, 'bridge_failed:' .. tostring(status)
  end
  return body
end

--- 解析行协议 → { version = '1', records = { {type=..., fields={...}, f={...}} } }
function Bridge.parseLines(body)
  local result = { version = nil, records = {} }
  for line in string.gmatch(body, '[^\r\n]+') do
    if line ~= '' then
      local f = splitTabs(line)
      local kind = f[1]
      if kind == 'qtna-lines' then
        result.version = f[2]
      elseif kind ~= 'count' and kind ~= 'end' and kind ~= '' then
        result.records[#result.records + 1] = { type = kind, f = f }
      end
    end
  end
  return result
end

--- 订单列表。opts 可以是：
---   'YYYY-MM-DD'                 指定某天（旧写法，兼容）
---   { filter='today'|'all'|'recent7', limit=40 }   相对视图（面板用）
---   { date='YYYY-MM-DD', limit=40 }              指定某天
--- 返回 orders 数组；失败 nil, errKind
function Bridge.orders(opts)
  local filter, date, limit
  if type(opts) == 'string' then
    date = opts
  elseif type(opts) == 'table' then
    filter = opts.filter
    date = opts.date
    limit = opts.limit
  end
  local parts = {}
  if type(date) == 'string' and date ~= '' then
    parts[#parts + 1] = 'date=' .. date
  elseif filter == 'all' or filter == 'recent7' then
    parts[#parts + 1] = 'filter=' .. filter
  else
    -- 今天：插件自己把日期算好（LrDate）。这样后端还没升级、不认 filter=today 时，
    -- 老接口 date= 也能正确过滤；新后端对 date= 与 filter=today 等价。
    local today = todayISO()
    if type(today) == 'string' and today ~= '' then
      parts[#parts + 1] = 'date=' .. today
    else
      parts[#parts + 1] = 'filter=today'
    end
  end
  if type(limit) == 'number' and limit >= 1 then
    parts[#parts + 1] = 'limit=' .. tostring(limit)
  end
  parts[#parts + 1] = 'format=lines'
  local body, err = Bridge.request('/plugin/orders?' .. table.concat(parts, '&'))
  if not body then
    return nil, err
  end
  local parsed = Bridge.parseLines(body)
  local orders = {}
  for _, r in ipairs(parsed.records) do
    if r.type == 'order' then
      local f = r.f
      orders[#orders + 1] = {
        id = nv(f[2]),
        orderNo = nv(f[3]),
        customer = nv(f[4]),
        statusText = nv(f[5]),
        packageName = nv(f[6]),
        date = nv(f[7]),
        time = nv(f[8]),
        photographer = nv(f[9]),
      }
    end
  end
  return orders
end

--- 一单的紧凑包（订单头 + 客户意见 + 文件 + 已选文件名）
--- 返回 table：{ order={...}, messages={...}, files={...}, picks={filename,...} }；失败 nil, errKind
function Bridge.orderBundle(orderId)
  local body, err = Bridge.request('/plugin/orders/' .. tostring(orderId) .. '?format=lines')
  if not body then
    return nil, err
  end
  local parsed = Bridge.parseLines(body)
  local bundle = { order = nil, messages = {}, files = {}, picks = {} }
  for _, r in ipairs(parsed.records) do
    local f = r.f
    if r.type == 'order' then
      bundle.order = {
        id = nv(f[2]),
        orderNo = nv(f[3]),
        customer = nv(f[4]),
        statusText = nv(f[5]),
        packageName = nv(f[6]),
        date = nv(f[7]),
        time = nv(f[8]),
        photographer = nv(f[9]),
      }
    elseif r.type == 'msg' then
      bundle.messages[#bundle.messages + 1] = {
        createdAt = f[2] or '',
        stage = f[3] or '',
        sender = f[4] or '',
        body = f[5] or '',
      }
    elseif r.type == 'file' then
      bundle.files[#bundle.files + 1] = {
        fsName = f[2] or '',
        kind = f[3] or '',
        url = f[4] or '',
      }
    elseif r.type == 'pick' then
      local name = f[2] or ''
      if name ~= '' and name ~= '-' then
        bundle.picks[#bundle.picks + 1] = name
      end
    end
  end
  return bundle
end

--- 给用户看的中文错误（OrdersDialog 直接用）。errKind 可以带 :status 后缀。
function Bridge.errorText(errKind)
  if errKind == 'desktop_off' then
    return '桌面端没开。\n\n请先打开「两小只摄影」桌面端（任务栏里有它的图标），再回到 Lightroom 重试。'
  elseif errKind == 'timeout' then
    return '桌面端响应超时。\n\n可能是桌面端正在忙或网络卡住了，等一下再点一次；还不行就重启桌面端。'
  elseif errKind == 'not_logged_in' then
    return '桌面端还没登录（或登录已过期）。\n\n请到桌面端重新登录店主账号，再回到 Lightroom 重试。'
  elseif type(errKind) == 'string' and string.find(errKind, '^bridge_failed:') then
    local status = string.gsub(errKind, '^bridge_failed:', '')
    return '端口通了，但桌面端返回了错误（HTTP ' .. status .. '）。\n\n试着重启桌面端；如果一直这样，把单号发给店主查一下。'
  end
  return '端口不通，试着重启桌面端。\n\n（插件会从 17321 扫到 17329，一个都没通。）'
end

return Bridge
