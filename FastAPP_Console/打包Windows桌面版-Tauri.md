# Windows 桌面版打包方案（推荐：Tauri 2 + NSIS）

> 结论先说：**用 Tauri，不用 Electron。**
> 你的工作台是纯网页（React + Vite），数据都在 NAS 的 API 上，不需要任何 Node 能力。
> Tauri 的壳只有 **6–10MB**，Electron 是 **120MB 起**，而两者功能对你的场景没有区别。

---

## 一、为什么是 Tauri

| | Tauri 2 | Electron |
|---|---|---|
| 安装包体积 | 6–10 MB | 120–200 MB |
| 安装后占用 | ~30 MB | ~250 MB |
| 内存（空载） | 60–90 MB | 200–300 MB |
| 用的是谁的浏览器 | 系统自带 WebView2（Win10 1803+ 一般都有） | 自带一份 Chromium |
| 需要什么工具链 | Rust + VS 生成工具（你都有） | 只要 Node |
| 掉签/被杀软误报 | 少 | 多 |

你已经有 VS2022、也下了 Rust，Tauri 的前置条件齐了。
唯一要注意的：**WebView2**（Win10 老版本可能没有，安装包时可以带一个 6MB 的 evergreen 引导器）。

---

## 二、一次性准备（只做一次）

```powershell
# 1. Rust 必须是 MSVC 工具链（不是 GNU）
rustup default stable-x86_64-pc-windows-msvc
rustc -V          # 看到 ...-pc-windows-msvc 就对了

# 2. 装 Tauri CLI（跟随项目版本，不要全局乱装）
cd "D:\Saas(DeepSeek)\FastAPP_Console"
pnpm add -D @tauri-apps/cli@^2
pnpm exec tauri --version
```

---

## 三、接入（我用脚本生成，你不用手写 `src-tauri`）

在 `FastAPP_Console` 下：

```powershell
pnpm exec tauri init --ci ^
  --app-name "两小只摄影" ^
  --window-title "两小只摄影 · 工作室后台" ^
  --frontend-dist "../dist" ^
  --dev-url "http://127.0.0.1:5173" ^
  --before-dev-command "pnpm dev" ^
  --before-build-command "pnpm build"
```

然后 `src-tauri/tauri.conf.json` 改三处（这是唯一需要手改的地方）：

```json
{
  "productName": "两小只摄影",
  "identifier": "com.qtna.studio",
  "app": {
    "windows": [{
      "title": "两小只摄影 · 工作室后台",
      "width": 1440, "height": 900,
      "minWidth": 1280, "minHeight": 700,
      "resizable": true, "center": true
    }],
    "security": { "csp": null }
  },
  "bundle": {
    "targets": ["nsis"],
    "windows": { "webviewInstallMode": { "type": "downloadBootstrapper" } }
  }
}
```

`minWidth: 1280` 正好接上你今天要的"最小宽度"——窗口自己就拉不小了。

---

## 四、打包

```powershell
cd "D:\Saas(DeepSeek)\FastAPP_Console"
pnpm exec tauri build
```

产物（两个，都在 `src-tauri\target\release\`）：

```
bundle\nsis\两小只摄影_0.1.0_x64-setup.exe   ← 给客户/自己装，约 8MB
两小只摄影.exe                                ← 绿色版，双击即用
```

首次编译要 5–10 分钟（Rust 编译依赖），之后增量 30 秒。

---

## 五、两个必踩的坑（现在就说）

**坑 1：API 地址要能被壳访问。**
开发时走 Vite 代理（`/api` → `192.168.100.249:3000`）没问题；
打包后没有 Vite 了，必须给绝对地址。在 `src/api.ts` 里：

```ts
const API_BASE = import.meta.env.VITE_API_BASE ?? ''   // 打包时注入
const url = API_BASE ? `${API_BASE}/api${path}` : `/api${path}`
```

打包：

```powershell
$env:VITE_API_BASE="http://192.168.100.249:3000"
pnpm exec tauri build
```

服务端 `cors()` 是放开的，`tauri://localhost` 和 `http://tauri.localhost` 都能调。
（正式卖软件时这一步要改成 HTTPS 域名，否则客户装完打不开。）

**坑 2：内网 IP 会变。**
NAS 的 `192.168.100.249` 是 DHCP 拿的，换路由器/重启可能变。
要么在 NAS 上设静态 IP，要么在软件里加一个"服务器地址"设置项（首启填一次，存 localStorage）。
后者更稳，建议 V2 就加上——反正以后要卖给别人，客户也不是你的内网。

---

## 六、备选（如果 Rust 编译出幺蛾子）

**A. 绿色版：不打包，浏览器 + 快捷方式**
```powershell
pnpm build
# 把 dist 丢给 NAS，或本地 npx serve dist
# 右键"创建快捷方式"，目标写：msedge --app=http://192.168.100.249:3000
```
零依赖、零体积，缺点是没有独立窗口图标、不能离线。

**B. Electron（能跑就行）**
```powershell
pnpm add -D electron electron-builder
```
体积 120MB+，但一条命令出 exe，不需要 Rust。

**我不推荐 B 作为长期方案**：以后自动更新、装多个版本、杀软误报都会成为客服成本。
真要做成商品，Tauri 是正路。

---

## 七、我的建议顺序

1. 明天先**不打包**，逻辑验证全跑一遍（打包会把 bug 藏进安装包里，反而难查）
2. 验证通过后，花 40 分钟做 `pnpm exec tauri build`，出那个 8MB 的 `setup.exe`
3. 装到另一台电脑上跑一遍"首启填服务器地址 → 登录 → 下单"，这才是真正的发布验收
