# FastAPP_Console —— 工作室后台（Windows / macOS / 浏览器）

店长与摄影师用的后台。同一份 React 代码，三种用法：

| 用法 | 怎么开 | 适合 |
|---|---|---|
| 浏览器 | `pnpm dev` 打开 `http://localhost:5173` | 现在就能用；店里那台电脑不用装东西 |
| 桌面 App | 加 `src-tauri/` 后 `pnpm tauri build` | 需要开机自启/托盘/本地导出时（这台机器没 Rust，暂缓） |
| 内网服务器 | `pnpm build` 后把 `dist/` 交给 nginx | 两个摄影师各自用浏览器访问 |

## 为什么先做浏览器版

后台不需要 SEO，但**需要"随时能打开"**。浏览器版零安装、改完刷新即生效、不用为 Windows 和 macOS 各维护一个安装包。
Tauri 只是外壳，价值是三件浏览器做不到的事：调用本地打印机、把对账单直接写成 xlsx 到本地磁盘、托盘常驻提醒。这三件都不影响先把后台跑起来。

## 跑起来

```bash
pnpm install
cp .env.example .env          # 改 VITE_API_TARGET 指向你的后端
pnpm dev                      # 打开 http://localhost:5173
```

开发期 `/api` 由 vite 代理到 `VITE_API_TARGET`（默认 `http://192.168.100.1:3000`），所以浏览器不会撞 CORS。
上线后把 `VITE_API_BASE` 设成 `https://api.你的域名`，`dist/` 直接交给 nginx 就行。

登录：手机号 + 验证码。后端 `DEV_LOGIN=1` 时点"发送验证码"会自动填 `1234` 并登录，不用配短信服务商。
账号要先建：`cd FastAPP_Server && npm run admin:create -- --phone 17333537970 --role admin`。

## 现在做了什么

- **登录与守卫**：没登录跳 `/login`；客户账号（小程序注册的）进不来——后台只给 `admin` / `photographer`。
- **工作台**：今天场次、等我处理、今日已收，加今天的时间线。**摄影师登录只看到自己的单**（这是旧系统最容易错的地方：查不到身份就默认成青麟）。
- **订单管理**：七态筛选；动作按钮由状态决定（`ACTIONS` 表的 `from`），不会出现"点了没反应"的按钮；交付时贴网盘链接，取消要二次确认。
- 其余 6 页是占位，导航骨架已通。

## 目录

```
src/
  api.ts            唯一数据入口（fetch + token + 类型），页面不拼 URL
  auth.tsx          登录态、守卫、isStaff
  ui.tsx            状态词映射、金额、Badge/Button/Field/Card/Empty
  styles.css        设计令牌（与小程序同一套色）
  components/Shell  左侧栏 + 角色过滤的导航
  pages/            Login / Dashboard / Orders / Placeholder
```

## 三条规矩（与小程序、安卓端一致）

1. 页面不直接 `fetch`，只调 `api.*`。
2. 能点哪些按钮，由状态算出来（`actionsFor(status)`），不写 `if (status === ...)` 散在各处。
3. 文案与状态词与客户端一致——客户在小程序看到"待付定金"，后台也是这四个字。

## 下一步

1. 拍摄排期页（调 `/api/admin/schedules`，月历 + 当天时段 + 冲突提示）
2. 小程序内容页（套餐/漫展/设备/公告的增删改，右侧实时预览用 Taro H5 + iframe）
3. 优惠券页（公开券 / 券码券、CDK 批量生成）
4. 数据看板（需要访问埋点，否则这个模块是假的）
5. 加 `src-tauri/`：`cargo tauri init` 后把 `dist/` 指过去

## 常见问题

- **连不上后端**：先 `curl http://<服务器IP>:3000/api/site/health`，别在浏览器里猜。
- **登录 401**：手机号没建号，或验证码过期（5 分钟）。
- **登录后白屏**：账号 role 是 `customer`，被守卫拦下了。
- **打包后接口 404**：`VITE_API_BASE` 没设，或者 nginx 没把 `/api` 反代到 Node。
