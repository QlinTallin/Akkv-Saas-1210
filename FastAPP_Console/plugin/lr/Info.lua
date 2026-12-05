--[[
Info.lua —— 两小只摄影 LrC 插件清单
插件标识 studio.qtna.lrbridge，版本 0.6.4。

菜单项（LrC 规定每个菜单项的 file 必须是独立脚本，不能带参数）：
  帮助 > 插件额外功能 > 今日订单…（常驻订单面板，可切 今天/全部/近 7 天/选日期）
  帮助 > 插件额外功能 > 从客户选图建收藏夹…
  文件 > 插件额外功能 > 查看客户意见…
]]

return {
  LrSdkVersion = 10.0,
  LrSdkMinimumVersion = 8.0,
  LrToolkitIdentifier = 'studio.qtna.lrbridge',
  LrPluginName = '两小只摄影',

  LrPluginInfoProvider = 'PluginInfoProvider.lua',

  -- 帮助菜单的「插件额外功能」（LrHelpMenuItems）
  LrHelpMenuItems = {
    {
      title = '今日订单…',
      file = 'EntryTodayOrders.lua',
    },
    {
      title = '从客户选图建收藏夹…',
      file = 'EntryCreateCollection.lua',
    },
  },

  -- 文件菜单的「插件额外功能」（LrExportMenuItems）
  LrExportMenuItems = {
    {
      title = '查看客户意见…',
      file = 'EntryViewMessages.lua',
    },
  },

  -- 插件管理器里显示的版本
  VERSION = { major = 0, minor = 6, revision = 4 },
}
