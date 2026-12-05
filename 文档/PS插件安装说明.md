# 两小只摄影 · Photoshop 面板插件 安装说明

版本 **0.1.1** ｜ 宿主 **Photoshop 23.0.0 及以上**（建议 **23.3+**，见文末「版本说明」）｜ 平台 Windows / macOS

修图时不用切窗口，就能在 PS 里看到「这张图属于哪一单、客户想怎么修」。

---

## 一、装一次 UXP Developer Tool（免费）

Photoshop 面板插件要靠 Adobe 官方的 **UXP Developer Tool** 加载（正式分发前都用它，免费，不需要 CC 付费订阅）。

1. 打开 Adobe 官网的 UXP Developer Tool 下载页（搜索「UXP Developer Tool」或访问 `developer.adobe.com/photoshop/uxp`），下载对应系统的安装包。
2. 安装后打开，用 **Adobe ID 登录**（免费账号即可）。
3. 建议同时把 Photoshop 更新到最新版，保持工具与 PS 版本接近。

> 也可以从 Creative Cloud 桌面端安装 UXP Developer Tool（如果已提供该条目）。

## 二、加载插件（两种方式，任选）

### 方式 A：直接从 zip 包（推荐，给同事/新电脑用）

1. 拿到 `PS插件-两小只摄影-0.1.1.zip`，**解压**到任意固定目录（压缩包内是 `qtna-panel/` 文件夹；UXP Developer Tool 加载的是文件夹，不是 zip 本身）。
2. 打开 UXP Developer Tool → 左上角 **Add Plugin** → 选择解压出来的 `qtna-panel/manifest.json`。
3. 在列表里点 **Load**（或右键 → Load）。状态变成 **Loaded** 即成功。
4. 回到 Photoshop，菜单栏 **增效工具（Plugins）› 两小只摄影**，面板就出来了；可拖到右侧与图层面板并排停靠。

### 方式 B：开发者本机（用仓库里的源码目录）

1. UXP Developer Tool → **Add Plugin** → 选 `D:\Saas(DeepSeek)\FastAPP_Console\plugin\uxp\qtna-panel\manifest.json` → **Load**。
2. 改完 `index.html / styles.css / main.js` 后，在 UXP Developer Tool 里点 **Reload** 即可看到效果，不必重装。

> 面板宽度范围 **240–600px**（默认停靠 320px），高度 400–2000px；宽度 ≤270px 或高度 ≤460px 时自动切换紧凑布局（240×400 也能正常用，字号不小于 11px、按钮不小于 24px）。

> 装法说明：多数人用 UXP Developer Tool 加载（方式 A / B）；如果你的 Photoshop 2025+ 在「增效工具 › 插件」里提供了直接安装 zip 的入口，也可以直接选上面的 zip（不需要 UTD），两种装法效果一致。

## 三、日常使用

- 打开面板后自动连接桌面端本地桥 `127.0.0.1:17321`，底部状态行会显示：
  - `已连接 127.0.0.1:17321`：正常；
  - `桌面端没开`：请先启动「两小只摄影」桌面端；
  - `桌面端还没登录`：在桌面端登录工作室账号后点面板右上角 ↻ 刷新。
- **当前文档卡**：自动读取 PS 当前打开图片的文件名/尺寸/分辨率，并用文件名与订单里的文件比对，命中后直接显示「客户 · 套系」和 `复制单号`（复制到剪贴板，方便搜单）。
- **客户需求卡**（淡粉底色，整个面板唯一高亮块）：当前订单最近 20 条留言。**客户说的话是白底块**，工作室回复是灰字；时间戳精确到分钟。
- **订单列表**：`今天 / 全部 / 近 7 天 / 日期` 切换；点任意一行展开该单的文件清单与已选图数量（绿色「已选」标记）。
- 右上角 **☾ / ☀** 切换浅色/深色主题（默认浅色，偏好会记住）；**↻** 刷新；**诊** 打开连接诊断（见下一节）。
- 诊断按钮 **诊**：连不上桌面端时先点它——它会自动测 fetch / XMLHttpRequest / uxp.network 三种请求、读回 manifest 权限、列出端口探测过程，输出一段纯文本，点「复制」就能发给我们定位。
- 底部 **打开桌面端**：重新检测桌面端；若没开，会提示你手动启动（浏览器权限限制，UXP 插件不能直接拉起 exe）。

### 连接诊断（连不上桌面端时先点它）

点面板右上角 **诊** 按钮，会展开「连接诊断（可复制发给工作室）」卡片，几秒后输出四段文本：

```text
两小只摄影 · Photoshop 面板连接诊断
面板版本：0.1.1
时间：2026-12-05T10:57:57.524Z
当前状态：已连接 127.0.0.1:17321
当前桥：http://127.0.0.1:17321（transport=fetch，桌面端版本=0.6.5）

① 对 http://127.0.0.1:17321/plugin/ping 的三种请求：
  fetch：成功 200（12ms）{"ok":true,"version":"0.6.5","port":17321}
  xhr：失败 Error：xhr network error（2ms）
  uxp.network：失败 Error：require("uxp").network 不可用（1ms）

② manifest 权限读回：
  network.domains：["http://127.0.0.1:17321", … , "http://localhost:17329"]（共 18 条）
  localFileSystem=fullAccess，clipboard=readAndWrite

③ 环境：
  UA / UXP 版本 / Photoshop 版本
  global fetch=function，XMLHttpRequest=function，uxp.network=function，localStorage=object，clipboard=object

④ 最近请求尝试（transport / url / 状态 / 错误名 / 错误信息）
  fetch /plugin/ping 200 ok（12ms）
  xhr /plugin/ping 0 NetworkError（2ms）
```

把整段文本点 **复制** 发给我们即可。常见结论：

- 三种请求都成功 → 说明网络通，问题在登录态或桌面端接口（先看状态行是否「桌面端还没登录」）。
- 只有一种成功 → 面板会自动用成功的那条通道，功能不受影响；把结果发我们即可。
- 三种请求都是 `NetworkError` 且面板提示「当前 Photoshop 不允许本地 http」→ 你这一版 PS 的 UXP 拦了明文 http，只能把桌面端桥升级为 **https（带本地证书）** 才能连；面板已做三路降级，之后不需要再改。
- fetch 失败但 xmlhttp 或 uxp.network 成功 → 面板会自动用成功的那条通道，功能不受影响。

## 四、常见问题

### 1. 面板空白 / 白屏 / 只有一条竖边

- 在 UXP Developer Tool 里选中本插件 → 打开 **Console / Debug**，看是否有红色报错（最常见的是文件路径被改动、`main.js` 加载失败）。
- 确认 `qtna-panel/` 里 `manifest.json`、`index.html`、`styles.css`、`main.js`、`icons/` 齐全；缺文件时 Load 会失败。
- 点 **Unload → Load** 重新加载；或重启 Photoshop 与 UXP Developer Tool。
- 若报「UXP version too low」，见第 4 条。

### 2. 底部显示「桌面端没开」

- **先点面板右上角「诊」**，把诊断文本复制发我们（最快定位）。
- 先启动「两小只摄影」桌面端，并保持运行（关掉窗口可能退出进程）。
- 浏览器打开 `http://127.0.0.1:17321/plugin/ping`，正常应返回 `{"ok":true,"version":"...","port":17321}`；打不开说明桌面端没跑起来或端口被占用。
- 插件会自动从 **17321 试到 17329**，并同时试 `127.0.0.1` 和 `localhost`，所以桌面端端口顺延了也能连上，不用手动改。
- 检查 Windows 防火墙是否拦截了本机回环端口；杀毒软件也可能拦截。
- 桌面端被移动/重装后，端口不变，插件无需重装。
- 若诊断里三种请求全是 `NetworkError`：这是 Photoshop 当前版本不允许本地明文 http，需要把桌面端桥升级为带证书的 https（见第五节）。

### 3. 显示「桌面端还没登录」

- 到桌面端登录工作室账号（插件用的是桌面端保存的登录态），然后点面板 ↻ 或重开面板。
- 若桌面端显示已登录但插件仍提示未登录，先在桌面端随便点一下页面刷新登录态，再回 PS 刷新。

### 4. 提示「UXP 版本低」/ manifest 加载失败

- 本插件用 **UXP manifest v5**，且声明了 `network` 权限（连本机桥），官方要求 **Photoshop 23.3+ / UXP 6+**。PS 23.0–23.2 可能能装但联网权限不完全可用——**建议直接升级 Photoshop 到 23.3 或更高/最新版**。
- 升级后重开 UXP Developer Tool 再 Load；仍失败则看 Console 里的具体错误行。

### 5. 当前文档一直「未匹配」

- 匹配规则是：PS 文档文件名（不含路径，大小写不敏感）与订单里的文件 `fsName` 一致，且该单出现在当前列表（今天/全部/近 7 天/选日期）里。
- 文件名被改过、加了 `.psd`/`-副本` 后缀、或在 Raw 里是 CR2/ARW 而订单登记的是 JPG，都可能匹配不上；可手动点订单查看。
- 正在比对时卡片显示「正在用文件名比对…」，稍等 1–2 秒或点 ↻。

### 6. 「复制单号」没反应

- 个别系统上 UXP 剪贴板不可用，插件会退回到浏览器剪贴板/文本框方案；仍失败时手动选中单号复制。
- 若整块按钮无响应，检查 manifest 的 `clipboard: "readAndWrite"` 是否被手动改掉。

### 7. 想卸载 / 停用

- 在 UXP Developer Tool 中选中插件 → **Unload**（临时停用）或 **Remove Plugin**（移除）。面板随 PS 关闭自动消失。

## 五、版本说明与已知限制

- 插件版本 **0.1.1**，与桌面端版本号无关；桌面端需 0.6.5+（本地桥 `/plugin/ping`、`/plugin/orders` 等接口）。
- **0.1.1 更新内容**：①连接更稳——三种请求自动降级（fetch → XMLHttpRequest → uxp.network）、端口 17321–17329 自动发现、`localhost` 与 `127.0.0.1` 都试、新增「诊」诊断按钮（结果可一键复制）；②窄面板不再溢出——最小宽度降到 240px，分段控件等分、超长文字省略号、全程无横向滚动；③高分屏更锐利——所有行高改为整数像素（11/15、13/17、12/16…）、卡片高度整数分配、去掉可半像素化的尺寸，125% 缩放下的锯齿明显减少。
- **开发机（无 Photoshop）无法验证、需真机确认的部分**：`app.activeDocument` 读取、UXP 内 `fetch/XMLHttpRequest/uxp.network` 对本地 http 的实际放行情况、`localStorage` 持久化、剪贴板、面板拖拽尺寸与媒体查询、订单文件匹配在真实数据上的表现。用户已在 PS 2025 真机装包成功；若某台机器异常，优先看对话框 Console 与「诊」输出。
- 面板不直接启动桌面端 exe（未声明 `launchProcess` 权限），「打开桌面端」只做检测与提示。

## 六、开发者自检（不需要 PS）

在仓库根目录：

```bash
# 1) 静态校验：manifest 字段、规范色板、字号/间距、UXP 不支持的 CSS、WCAG 对比度
node FastAPP_Console/plugin/uxp/check.mjs

# 2) Edge headless 截图 + 运行时自检（浅色/深色/240/300/125% 五档，含溢出与整数布局断言）
node FastAPP_Console/plugin/uxp/screenshots.mjs
```

- 产物：`发布包\验证截图-0.1.1-PS\`（6 张截图 + 自检 JSON + 报告 + `07-改前改后2倍放大对比.png`；`06-诊断面板-320x900.png` 是诊断浮层的真实截图）。
- 改前/改后像素对比（开发用）：`node FastAPP_Console/plugin/uxp/compare-zoom.mjs capture before|after <目录>`，再 `compose <出图> <before目录> <after目录>`。
- 图标重新生成：`powershell -NoProfile -ExecutionPolicy Bypass -File FastAPP_Console/plugin/uxp/make-icons.ps1`。
- 静态校验会以非零退出码报告问题；截图脚本同样会在自检失败时退出 1。

## 七、目录结构

```
FastAPP_Console/plugin/uxp/
├── check.mjs            # manifest/CSS/对比度 静态校验
├── screenshots.mjs      # Edge headless 截图 + 运行时自检
├── compare-zoom.mjs     # 改前/改后 2× 放大像素对比（开发工具）
├── make-icons.ps1       # 生成 23/46px 面板图标
└── qtna-panel/          # 插件本体（zip 内即此目录）
    ├── manifest.json
    ├── index.html
    ├── styles.css
    ├── main.js
    └── icons/icon.png, icon@2x.png
```
