--[[ EntryViewMessages.lua —— 文件 > 插件额外功能 > 查看客户意见… 的入口（薄） ]]

local dir = (_PLUGIN and _PLUGIN.path) or '.'
local Menu = assert(loadfile(dir .. '/Menu.lua'))(dir)
Menu.viewMessages()
