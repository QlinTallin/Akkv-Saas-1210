# 两小只摄影 · 商家端（Android）

工作室自己用的 App：**今天谁要来拍、谁还没付款、谁要看试修图、成片发没发**。
客户用的那个是微信小程序（`FastAPP_New`），后端是同一个（`FastAPP_Server`）。

## 一、和旧版的关系

旧版也是 Expo + React Native（秒哒导出的 `app-fcr0k5j8s8w4`），能跑但改不动：
`(tabs)/marketing.tsx` 一个文件 1561 行、36 个 `useState`；`db/api.ts` 1831 行；
数据层直连 Supabase，`getCurrentPhotographer()` 拿不到用户时**静默返回 `'qinglin'`**——
等于用错人的身份写数据，还查不出来。

这一版只保留了"看起来、用起来一样"的部分，内部全换了：

| | 旧版 | 这一版 |
|---|---|---|
| 后端 | Supabase（RLS + 55 个 SQL 函数） | 自建 Express + MySQL（25 个接口） |
| 取数 | 每页自己 `useState` + `useEffect` | `useQuery` 一个入口，带缓存与下拉刷新 |
| 弹层 | 每页手写 `visible` 布尔 | `Sheet` 组件 + `OrderActions` 统一入口 |
| 样式 | NativeWind（babel 转换 + 版本绑定） | `StyleSheet` + 一份 `theme/tokens.ts` |
| 状态 | 页面里一堆 `if (status === ...)` | `actionsFor(status)` 决定能点哪些按钮 |
| 身份 | 查不到就默认青麟 | 登录态由 token 决定，后端每次校验 role |
| 依赖 | 40+ 个包（rn-primitives ×24、sentry、supabase） | 11 个直接依赖 |

## 二、跑起来（内网，5 分钟）

前提：后端已经能在浏览器打开 `http://192.168.100.1:3000/api/site/health`。

```bash
cd FastAPP_Merchant
pnpm install          # 或 npm install
cp .env.example .env  # 把 EXPO_PUBLIC_API_BASE 改成你的后端地址
pnpm start            # 起 Metro，手机装 Expo Go 扫二维码
```

第一次打开会停在登录页，**点"改地址"可以随时改后端地址**（不用重新打包）——内网调试时特别有用。

> 手机和服务器必须同一网段。Android 9+ 默认禁止明文 HTTP，
> **Expo Go 和开发版允许**，所以内网用 Expo Go 测；正式 APK 要走 https 域名。

登录用工作室手机号 + 验证码。后端 `DEV_LOGIN=1` 时验证码会**自动填好**并提示，
不需要短信服务商。

## 三、打包 APK

三条路，按你手上的工具选：

### A. EAS 云构建（最省事，需要 Expo 账号）

```bash
npm i -g eas-cli
eas login
eas build -p android --profile preview   # 产出可直接安装的 .apk
```

免费额度够用（每月有限次数，排队）。产物在 expo.dev 后台下载。
正式上架 Google Play 用 `--profile production`（出 `.aab`）。

### B. 本地打包（需要 Android Studio + JDK 17）

```bash
npx expo prebuild -p android          # 生成 android/ 工程
cd android && ./gradlew assembleRelease
# 产物：android/app/build/outputs/apk/release/app-release.apk
```

Windows 下用 `gradlew.bat assembleRelease`。第一次会下载 Gradle 与 SDK，约 1–2 GB。

### C. 只做内测（最快，不打包）

装 **Expo Go**，`pnpm start` 扫码即可。给合伙人/兼职摄影师临时用也够了。

> 换 `app.json` 里的 `android.package`（现在是 `com.fastapp.merchant`）再上架，
> 这个名字一旦发布就不能改。

## 四、目录结构

```
app/                      路由（expo-router，文件即页面）
  _layout.tsx             Stack + AuthProvider
  index.tsx               启动分流：登录了去工作台
  login.tsx               手机号 + 验证码 + 改后端地址
  (app)/                  底部 Tab 的五个页
    workbench.tsx         今天：场次 / 待处理 / 今日已收 + 今日时间线
    orders.tsx            全部订单 + 状态筛选
    schedule.tsx          月历排期 + 某天时段余量 + 当天订单
    photos.tsx            客片上传 / 删除
    me.tsx                账号、统计、测试连接、退出
  order/[id].tsx          订单详情 + 可执行动作
  coupons.tsx             CDK 核销
src/
  api/                    endpoints / http / index / types（唯一数据出口）
  auth/                   AuthProvider（token + 用户 + 401 自动登出）
  hooks/useQuery.ts       useQuery / useMutation / invalidate
  components/ui/          Button Card Badge Field Screen Segmented Sheet States
  components/biz/         OrderCard StageBar MonthGrid ScheduleCalendar
                          OrderActions RetouchSheet DeliverySheet RescheduleSheet
  lib/                    format（金额/日期） order-status（状态机） storage
  theme/tokens.ts         颜色 / 间距 / 圆角
```

## 五、三条规矩（和客户端一样，别破例）

1. **页面不写取数**：只用 `useQuery`，加载/错误/空态交给组件。页面超过 120 行就该拆。
2. **状态决定按钮**：新增一个订单动作时，只改 `lib/order-status.ts` 的 `actionsFor` 与 `ACTION`，
   不要在页面里加 `if`。后端 `assertTransition` 是最终裁判（非法迁移返回 409）。
3. **样式只用 tokens**：颜色写死的后果是小程序端踩过的坑——`bg-primary/12` 没被生成，
   标签只剩字没有底色。这里所有颜色都在 `theme/tokens.ts`，要改整站色调只改一处。

## 六、用到的接口

| 页面 | 方法 | 路径 |
|---|---|---|
| 登录 | POST | `/api/auth/phone-code`、`/api/auth/phone-login`、`GET /api/auth/me` |
| 工作台/订单 | GET | `/api/admin/orders?date=&status=` |
| 订单详情 | GET | `/api/orders/:id` |
| 订单动作 | PATCH | `/api/admin/orders/:id`（`action` + 可选 `stage` / `downloadUrl` / `retouchImages` / `scheduledDate`+`slotStart`+`slotEnd`） |
| 排期 | GET | `/api/admin/schedules?month=&photographer=` |
| 客片 | GET/POST/DELETE | `/api/admin/photos`、`/api/admin/photos/:id` |
| 上传 | POST | `/api/upload`（返回图片 URL 字符串） |
| 券 | GET/POST | `/api/coupons`、`/api/coupons/redeem` |

商家动作只有这六个：`mark_shot`（拍完）、`upload_retouch`（传试修）、
`confirm_offline_payment`（线下收款，必须带 `stage: 'deposit' | 'balance'`）、
`send_delivery`（发成片链接）、`reschedule`（改签）、`cancel`（取消）。

## 七、金额与时间

- **金额全部是「分」**：接口收发都是整数分，只有显示时 `yuan()` 转成元。
  不要在中间任何地方写 `* 100` 或 `/ 100`。
- **日期是 `YYYY-MM-DD`，时段是 `HH:mm`**，服务端统一按 `Asia/Shanghai`。
  客户端算日期一律用 `lib/format.ts` 里的函数（用 UTC 构造再取 UTC 分量，避免时区偏移一天）。

## 八、常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 打开就"连不上后端" | 地址写错 / 不同网段 / 防火墙 | 浏览器先开 `/api/site/health` |
| 登录提示"这是客户账号" | 用了客户手机号 | 用 `npm run admin:create` 建的商家号 |
| 上传图片失败 | 后端 `uploads/` 无写权限，或 `PUBLIC_BASE` 配置错 | 看图片 URL 是不是 `http://内网IP:3000/uploads/...` |
| 点动作报 409 | 状态已经被别人改过（比如两端同时操作） | 下拉刷新后重试 |
| 打包后白屏 | Metro 没找到 `babel-preset-expo` | 已在 devDependencies 里，重装依赖即可 |

## 九、下一步

- 试修图现在是"选图 → 上传 → 提交"，后续可以做**断点续传**（弱网漫展现场很常见）；
- 交付链接可以接**对象存储签名 URL**，替代网盘；
- 打正式包前把 `app.json` 的图标与启动图补上（现在没有，装出来是默认图标）。
