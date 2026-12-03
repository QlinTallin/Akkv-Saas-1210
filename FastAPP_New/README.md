# 两小只摄影 · 小程序（完全重构版）

Taro 4.1.10 + React 18 + TypeScript + Tailwind（weapp-tailwindcss）。
**UI 与交互对齐旧版，内部逻辑全部重写**：数据层只有一处出口、页面不再持有业务状态、后端接口是显式契约。

---

## 快速开始

```bash
pnpm install

# 开发（watch 编译到 dist/）
pnpm dev

# 产出（上传微信后台用）
pnpm build
```

用**微信开发者工具**打开 `dist/` 目录即可预览（`project.config.json` 里 `miniprogramRoot` 已指向 `dist/`）。

上传前必须改一处：`project.config.json` 的 `appid` 换成你自己的小程序 AppID。

```bash
pnpm typecheck   # tsc --noEmit
```

---

## 两种运行模式

`.env` 控制：

```ini
# 后端地址（还没部署时留占位）
TARO_APP_API_BASE=https://api.example.com

# 1 = 用内置 mock 数据，不需要后端
TARO_APP_USE_MOCK=1

TARO_APP_APPID=wx3ac3f653002c2ab6
```

| 模式 | `TARO_APP_USE_MOCK` | 说明 |
|---|---|---|
| mock | `1` | 所有接口走 `src/api/mock`，内存态，刷新即还原。可以在没有后端时把整套流程走完（下单 → 支付模拟 → 标记拍摄 → 上传试修 → 收图 → 尾款 → 交付） |
| 真实后端 | `0` | 所有请求发往 `TARO_APP_API_BASE`。域名必须加入小程序后台的 request 合法域名，否则会提示"域名未加入 request 合法域名" |

### 连本机 / 内网后端（`FastAPP_Server`）

后端在 `D:\Saas(DeepSeek)\FastAPP_Server`，默认监听 `3000`。把 `.env` 改成：

```ini
# 本机调试（开发者工具跑在同一个电脑上）
TARO_APP_API_BASE=http://127.0.0.1:3000
# 内网网关（手机真机预览时用，换成网关实际 IP）
# TARO_APP_API_BASE=http://192.168.100.1:3000
TARO_APP_USE_MOCK=0
```

然后**必须**在微信开发者工具里勾上：详情 → 本地设置 →「不校验合法域名、web-view、TLS 版本以及 HTTPS 证书」，
否则 `http://` 请求会被直接拦掉。

三种环境的差别只有这一行地址：

| 环境 | `TARO_APP_API_BASE` | 需要做什么 |
|---|---|---|
| 本机 | `http://127.0.0.1:3000` | 勾"不校验合法域名" |
| 内网网关 | `http://192.168.100.1:3000` | 同上；手机与网关同一内网，预览时开"开发调试" |
| 上线 | `https://api.你的域名.com` | 域名备案 + 配 request 合法域名（不能带端口、不能是 IP） |

> 上线前记得把 `project.config.json` 里的 `appid` 换成自己的（现在是秒哒那个 `wx3ac3f653002c2ab6`）。

---

## 目录结构

```
src/
├── api/            # 唯一的网络出口
│   ├── http.ts         # 请求封装、token、401、错误归一化
│   ├── endpoints.ts    # 路径常量（前后端唯一对照表）
│   ├── index.ts        # api.xxx 领域方法，页面只调这些
│   └── mock/           # mock 数据与路由（后端照着写即可）
├── auth/           # 登录上下文（微信 / 手机号 / 游客）
├── components/
│   ├── ui/             # 原子组件：Button Field Sheet Price…
│   ├── common/         # 通用块：Section EmptyState DocView…
│   ├── biz/            # 领域组件：OrderCard MonthCalendar…
│   └── layout/         # PageShell：加载/失败/空/正常四态
├── hooks/          # useQuery useMutation useForm useSheet useCalendar
├── shared/         # 纯逻辑：types constants format pricing order-status
├── lib/            # feedback（toast/confirm）、navigate（路由表）
├── pages/          # 15 页（客户端 14 + 组件陈列 1；商家端不在此工程）
└── app.config.ts   # 路由与 tabBar
```

### 三条硬规则

1. **页面不超过 80 行**，且只允许四类东西：hook 调用、组件、布局 `<View>`、跳转。出现 `useState` 堆叠、`useEffect` 取数、直接写 URL，都算错。
2. **状态归位**：服务端数据 → `useQuery`；表单 → `useForm`；弹层 → `useSheet`；派生数据 → `shared/*` 纯函数。判断标准："这个 state 能不能跟着组件一起搬走？"
3. **纯逻辑不碰 UI**：金额、日期、订单状态机都在 `shared/`，可以在 Node 里直接单测。

---

## 与旧版的关键差异

| 方面 | 旧版 | 本版 |
|---|---|---|
| 后端 | 秒哒托管的 Supabase，前端直连数据库 | 自建 HTTP API，前端只认 `/api/*` |
| 取数 | 每个页面自己 `useEffect` + 多个 loading/error state | `useQuery` 统一缓存与失效 |
| 弹层 | 8 处手搓 `visible` 布尔 + 字段态 | `Sheet` + `useSheet` |
| 表单 | booking 一个页面 19 个 `useState` | `useForm`（一个 values 对象） |
| 登录 | 5 条并存路径，含假邮箱 `@miaoda.com`、冷启动自动建游客账号 | 3 条：微信、手机号、游客（显式触发） |
| 类型 | 两端各写一套，字段名都不同（`total_amount` vs `totalAmount`） | 一套 `shared/types.ts`，金额统一用**分**（integer） |
| 订单状态 | 页面里散落 if/else | `shared/order-status.ts` 状态机，`actionsFor(status, role)` |
| 商家端 | 13 个 admin 页塞在客户小程序里 | **不在客户小程序里**。订单/排期/客片/券码归 Windows 桌面端与独立商家小程序；`/api/admin/*` 接口保留不动 |

金额一律用**分**存取，展示时用 `formatMoney()` 转 `¥1,299`。旧库是「元」，迁移时 ×100。

---

## 后端接口契约

### 通用约定

- 基础路径 `/api`，全部 `Content-Type: application/json`
- 认证：`Authorization: Bearer <token>`，登录接口不需要
- 成功响应：`{ "data": ... }`，列表可带 `{ "meta": { "total": 123 } }`
- 失败响应：HTTP 4xx/5xx + `{ "code": "ORDER_NOT_FOUND", "message": "订单不存在" }`
- 时间：日期 `YYYY-MM-DD`，时段 `HH:mm`
- 金额：整数，单位**分**

### 接口清单

| 方法 | 路径 | 说明 | 请求 | 响应 |
|---|---|---|---|---|
| POST | `/api/auth/wechat-login` | 微信登录 | `{code}` | `{token,user}` |
| POST | `/api/auth/phone-code` | 发验证码 | `{phone}` | `{sent}` |
| POST | `/api/auth/phone-login` | 手机号登录 | `{phone,code}` | `{token,user}` |
| POST | `/api/auth/guest` | 游客 | — | `{token,user}` |
| GET | `/api/auth/me` | 当前用户 | — | `User` |
| GET | `/api/site` | 站点内容（一次性下发首页所需全部数据） | — | `SiteContent` |
| GET | `/api/schedules` | 排期 | `?month=2026-12&photographer=qinglin` | `ScheduleDay[]` |
| GET | `/api/coupons` | 券列表 | — | `{available,mine}` |
| POST | `/api/coupons/:id/claim` | 领券 | — | `{available,mine}` |
| POST | `/api/coupons/redeem` | CDK 核销 | `{code}` | `CouponCode` |
| GET | `/api/orders` | 我的订单 | `?status=` | `Order[]` |
| POST | `/api/orders` | 下单 | `CreateOrderInput` | `Order` |
| GET | `/api/orders/:id` | 订单详情 | — | `Order` |
| PATCH | `/api/orders/:id` | 改地点/取消 | `Partial<Order>` | `Order` |
| POST | `/api/orders/:id/pay` | 支付 | `{stage:'deposit'\|'balance'}` | `PayParams` |
| POST | `/api/orders/:id/retouch-confirm` | 确认收图 | — | `Order` |
| POST | `/api/bind-phone` | 补手机号 | `{phone}` | `User` |
| POST | `/api/feedback` | 反馈 | `{type,content,contact?}` | `{ok}` |
| GET | `/api/admin/orders` | 后台订单 | `?date=&status=` | `Order[]` |
| PATCH | `/api/admin/orders/:id` | 后台动作 | `{action,...payload}` | `Order` |
| GET | `/api/admin/schedules` | 后台排期 | `?month=&photographer=` | `ScheduleDay[]` |
| GET | `/api/admin/photos` | 客片列表 | — | `Photo[]` |
| POST | `/api/admin/photos` | 新增客片 | `{url,title,category}` | `Photo` |
| DELETE | `/api/admin/photos/:id` | 下架客片 | — | `{ok}` |
| POST | `/api/upload` | 上传图片（multipart） | `file` | `{url}` |

`action` 取值：`mark_shot` / `upload_retouch` / `send_delivery`（带 `downloadUrl`）/ `confirm_offline_payment` / `reschedule` / `cancel`。

### 运营配置：`GET /api/site` 必须带 `config`

这些字段**以前写死在前端**（改一次要发版、还要过微信审核），现在全部由后端下发。
前端有兜底值（`src/shared/constants.ts` 的 `DEFAULT_CONFIG`），后端没给也能跑，但**定金比例、摄影师名单、时段模板必须由后端接管**。

```jsonc
{
  "data": {
    "studio": { "...": "" },
    "packages": [],
    "photos": [],
    "comicCons": [],
    "equipment": [],
    "partners": [],
    "notices": [],
    "texts": {},
    "config": {
      "photographers": [
        { "value": "qinglin", "label": "青麟", "intro": "偏冷调，擅长大光比与夜景", "active": true }
      ],
      "payment": { "depositRate": 0.3, "minDepositCents": 5000, "onlineEnabled": true },
      "slots": [{ "start": "10:00", "end": "12:00", "capacity": 1 }],
      "categories": [{ "value": "all", "label": "全部" }],
      "policies": { "deposit": "拍摄前 7 天可免费改签一次…" }
    }
  }
}
```

| 字段 | 为什么必须在后端 | 对应旧系统 |
|---|---|---|
| `payment.depositRate` / `minDepositCents` | **收钱链路**，改比例不能发版 | `payment_config` 表 |
| `photographers[]` | 加第三位摄影师、暂停接单 | 旧系统是 TS 枚举 `'qinglin'\|'xiaqi'`，加人必须改代码 |
| `slots[]` | 时段与每时段可接单数 | 旧系统写死在 `buildSchedule` 与迁移脚本 |
| `categories[]` | 客片分类会随风格变化 | 旧系统写死在 `PHOTO_CATEGORIES` |
| `policies` | 改签/退款说明是运营文案 | 旧系统散落在页面里 |

仍然留在构建期的（**故意不后端化**）：tabBar 文案与图标、订单六态文案、字段枚举（`ServiceType` / `LocationType`）。这些是交互骨架，改它们等于改产品。合规三件套（隐私政策 / 已收集清单 / 第三方共享清单）目前是静态页，将来可挪到 `config` 里，但法律文本改动频率低，暂不占用接口。

### 类型定义

唯一来源是 `src/shared/types.ts`，后端建模直接照抄字段名即可。
**mock 的 `src/api/mock/index.ts` 就是一份可运行的接口实现说明**：URL、参数、返回结构、状态推进规则都在里面。

### 支付这一块

`/pay` 返回的是小程序 `Taro.requestPayment` 需要的 5 个字段：

```json
{ "timeStamp": "...", "nonceStr": "...", "package": "prepay_id=...", "signType": "RSA", "paySign": "..." }
```

真正的支付安全在服务端：下单接口（微信 v3）→ 回调验签 → 校验金额 → 幂等更新订单。**回调必须验 `Wechatpay-Signature`**，旧系统没验。

---

## 后端实现顺序（建议）

1. `GET /api/site` + `GET /api/schedules` —— 首页和预约页立刻能看
2. `POST /api/auth/*` + `GET /api/orders` —— 登录与"我的订单"
3. `POST /api/orders` + `GET /api/orders/:id` —— 下单链路
4. `POST /api/orders/:id/pay` + 微信回调 —— 收钱（最后做，风险最高）
5. `/api/admin/*` 5 个接口（商家端做 Windows 与独立商家小程序时用，当前小程序不调用）
6. `POST /api/upload` —— 客片与试修图

---

## 开发提示

- 想看所有组件长什么样：把 `pages/kitchen-sink/index` 临时设为首页，一屏可点可改 props。
- 后端没就绪时保持 `TARO_APP_USE_MOCK=1`，前端可以先交付、先上传体验版。
- `src/api/mock/data.ts` 里的文案与价格来自旧版真实配置（青麟/夏七、单人正片 ¥238、双人 ¥300、团片 ¥88/人 5 人起）。
- 深色模式跟随系统（`app.config.ts` 的 `darkmode` + `src/theme.json`），不需要 JS 干预。
