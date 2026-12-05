--[[ EntryCreateCollection.lua —— 帮助 > 插件额外功能 > 从客户选图建收藏夹… 的入口（薄） ]]

local dir = (_PLUGIN and _PLUGIN.path) or '.'
local Menu = assert(loadfile(dir .. '/Menu.lua'))(dir)
Menu.createCollection()
