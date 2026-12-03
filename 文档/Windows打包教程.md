# Windows 工作台打包教程（Tauri）

目标：把 `FastAPP_Console` 打成 `两小只摄影.exe`（安装包），双击就能用，不用开浏览器。

你已经有的：Node 26、Rust 1.100、Visual Studio 2022（含 C++ 生成工具）、WebView2（Win10/11 自带）。
还缺的：Tauri CLI、`src-tauri` 工程目录、`VITE_API_BASE`。

---

## 第 0 步：先备份

```bat
cd /d "D:\Saas(DeepSeek)"
git add -A && git commit -m "打包前存档"
```
出任何岔子都能 `git checkout -- .` 回到这一步。

## 第 1 步：装 Tauri CLI（只装到项目里，不装全局）

```bat
cd /d "D:\Saas(DeepSeek)\FastAPP_Console"
npm i -D @tauri-apps/cli
```
装完 `package.json` 会多一行 `"@tauri-apps/cli"`，`node_modules\.bin\tauri.cmd` 出现即可。

## 第 2 步：写死 API 地址（**最容易漏的一步**）

网页版靠 `vite.config.ts` 的代理转发 `/api`，**装成 exe 之后没有代理了**，必须写死。

新建 `D:\Saas(DeepSeek)\FastAPP_Console\.env.production`：

```
VITE_API_BASE=http://192.168.100.249:3000
```

验证：`npm run build` 后，`dist\assets\*.js` 里能搜到 `192.168.100.249`。
搜不到就是没生效，别往下走。

## 第 3 步：初始化 Tauri 工程

```bat
npx tauri init
```
逐条回答：

| 问题 | 填什么 |
| --- | --- |
| App name | `两小只摄影` |
| Window title | `两小只摄影 · 工作台` |
| Frontend dist | `../dist` |
| Dev URL | `http://localhost:5173` |
| Frontend dev command | `npm run dev` |
| Frontend build command | `npm run build` |

生成 `src-tauri\` 目录（含 `tauri.conf.json`、`Cargo.toml`、`src\main.rs`）。

## 第 4 步：改三处配置（`src-tauri\tauri.conf.json`）

```json
{
  "productName": "两小只摄影",
  "identifier": "studio.qtna.workbench",
  "app": {
    "windows": [{ "title": "两小只摄影 · 工作台", "width": 1440, "height": 900, "minWidth": 1280, "minHeight": 720 }]
  },
  "build": { "frontendDist": "../dist", "beforeBuildCommand": "npm run build" }
}
```
- `identifier` 必须是反着写的域名，**不能改**（改了等于另一个软件）。
- `minWidth: 1280` 就是之前定的最小宽度，装成客户端后窗口拉不窄。

## 第 5 步：打第一个包

```bat
npm run tauri build
```
第一次要编译 Rust，**5～15 分钟**，屏幕没反应是正常的。

产物：
- `src-tauri\target\release\bundle\msi\两小只摄影_0.1.0_x64_en-US.msi`
- `src-tauri\target\release\bundle\nsis\两小只摄影_0.1.0_x64-setup.exe`

**发给你自己用就发那个 `-setup.exe`**（NSIS 装得快，不需要管理员权限）。

## 第 6 步：装到干净机器上验证（必做）

1. 复制 `setup.exe` 到另一台 Windows（或新建一个本地用户）。
2. 安装 → 打开 → 登录 `13800000000` + 验证码 `1234`。
3. 逐个点：工作台、订单、排期、设备、设置。
4. **关掉浏览器、关掉 `npm run dev`** 再试一遍——很多人打包后忘了这一步，看到的是 dev 服务，不是 exe。

## 常见错误对照表

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 打开是白屏 | `VITE_API_BASE` 没生效，接口全 404 | 回到第 2 步，重建 |
| 登录转圈后失败 | 后端 CORS 拦了 `tauri://localhost` | 在 `FastAPP_Server/src/index.ts` 的 cors 配置里加该 origin |
| `link.exe not found` | 没装 MSVC C++ 生成工具 | 打开 VS Installer，勾"使用 C++ 的桌面开发" |
| `error: failed to run custom build command` | Rust target 缺失 | `rustup target add x86_64-pc-windows-msvc` |
| 图标是默认的 | 没放图标 | 把 1024×1024 png 放 `src-tauri\icons\icon.png`，跑 `npx tauri icon src-tauri/icons/icon.png` |

## 打包之后的三条铁律

1. **API 地址写死在包里**：换服务器要重新打包，不是改配置文件。
2. **升级要重新装**：现在没做自动更新，用户得手动装新包。
3. **包里不含数据**：数据库和图片都在 NAS，客户端只是壳。
