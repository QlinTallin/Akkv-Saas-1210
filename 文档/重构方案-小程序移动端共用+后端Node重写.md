# 最小可行重构方案

**目标**：重写小程序 + 让小程序与移动端共用代码 + 后端从 Supabase 换成自己的 Node 服务。
**范围**：iOS 暂停、桌面/Web 暂停、Redis 暂缓。
**人力**：你（主导 + 指导）+ 朋友（软件工程专业学生，0 项目经验）。
**服务器**：1 台 2C4G。

---

## 0. 判断：可行，但有三件事要先定

| 判断 | 结论 |
|---|---|
| 技术可行性 | ✅ 可行。31 张表里 9 张是重复表，重写正好合并；数据只有 1.4 MB + 40 MB 图片，迁移窗口分钟级 |
| 共用代码 | ✅ 可行，**但共用的不是 UI**。小程序（Taro）和移动端（RN）的组件无法互换，能共用的是类型、API 客户端、业务规则、校验 |
| 带 0 经验学生 | ⚠️ 可行，但**任务的切分方式决定成败**（见第 5 节）。给错了会变成你救火 |
| MySQL | ⚠️ 可行，但**代价是数据迁移要多一步 ETL**（PG 的 dump 不能直接进 MySQL，见 3.5） |
| 时间 | 乐观 4–6 周（两人 + AI 辅助），**不含域名备案等待** |

**三件必须先定的事**（不定的会中途卡死）：

1. **备案 HTTPS 域名**——小程序的 `request` 合法域名必须是已 ICP 备案的域名，`backend.miaoda.online` 不是你的。**备案 2–4 周，是整条路的最长关键路径，今天就该去办。** 没有它，后端写完了小程序也连不上。
2. **小程序 AppID 是不是你的**——`project.config.json` 里是 `wx3ac3f653002c2ab6`，但 `projectname` 还是模板名 `taro-react-starter`。如果这是秒哒代注册的服务商 appid，你换不了主体，重写也发不了版。
3. **微信支付商户号 + API v3 证书**——现在都在秒哒的 `secrets.json` 里。支付回调是唯一**不能交给朋友做**的模块（签名、证书、幂等，错一步就是资损）。

---

## 1. 共用代码：能共用什么，不能共用什么

### 1.1 一条硬约束（先讲清楚，否则方案会错）

| | 小程序 | 移动端 |
|---|---|---|
| 框架 | Taro 4.1.10 | Expo 55 / RN 0.83.2 |
| React | **^18**（`@tarojs/react@4.1.10` 的 peer 是 `react@^18`） | **19.2.0** |

**两个 React 大版本无法统一。** 所以：

- 共享包**绝对不能**出现 `import React`、JSX、hooks、context —— 一旦有了，pnpm 会装两份 React 或运行时报错。
- 共享包 = **纯 TypeScript**，只依赖 `zod`。

> 顺带排除一条看起来很美、实际会翻车的路：**Taro 的 React Native 目标**（`@tarojs/plugin-platform-rn`）能"一套代码出小程序 + App"，但它同样把 React 锁在 18、生态和调试体验都很差。你的移动端已经是 Expo 55 了，别往回退。

### 1.2 分工表

| 层 | 能否共用 | 说明 |
|---|---|---|
| 数据模型（TS 类型） | ✅ | 现在两端是 `OrderRow`(40 字段) 和 `PmOrder`(30 字段)，重写时只留一套 |
| 校验规则 | ✅ | 用 `zod`，两端同一份 schema，后端也复用（**这是最大的收益**） |
| API 客户端 | ✅ | 纯 `fetch` 封装，**通过参数注入**实现，不在包里直接引 `Taro.request` |
| 业务规则 | ✅ | 订单六态状态机、优惠券抵扣计算、金额格式化、日期工具 |
| 常量/枚举 | ✅ | 订单状态、优惠券类型、摄影师 id |
| 权限判断（谁能看什么） | ⚠️ | 规则可共用，**但真正的校验必须在后端**，前端那份只用于隐藏按钮 |
| UI 组件 | ❌ | `<View>` vs `<div>`，没有低成本方案 |
| 路由 | ❌ | Taro 路由 vs expo-router |
| 平台能力（存储/支付/分享/选图） | ❌ | 用**适配器接口**隔离（见 1.4） |

### 1.3 仓库结构

```
saas/
├── pnpm-workspace.yaml
├── .npmrc
├── apps/
│   ├── miniprogram/          # Taro 4.1.10 + React 18 + Zustand（沿用现有）
│   ├── mobile/               # Expo 55 + RN 0.83（沿用现有）
│   └── server/               # Node + Fastify + Prisma
└── packages/
    ├── contracts/            # 类型 + zod schema（零依赖，只依赖 zod）
    ├── core/                 # 业务规则：状态机 / 金额 / 日期 / 优惠券
    ├── api-client/           # HTTP 客户端（注入 fetch + baseUrl + getToken）
    └── platform/             # 各端适配：storage / toast / 剪贴板
```

### 1.4 三个必须注入的东西（否则"共用"会变成"到处 if 判断平台"）

```ts
// packages/api-client/src/index.ts
export interface HttpClientConfig {
  baseUrl: string
  getToken: () => Promise<string | null>
  fetchImpl: typeof fetch          // 小程序注入 Taro.request 包装，RN/Node 用原生 fetch
  onUnauthorized?: () => void
}
export function createClient(cfg: HttpClientConfig) { /* ... */ }
```

```ts
// packages/platform/src/types.ts
export interface StorageAdapter {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
}
```

小程序端给 `Taro.getStorage`，移动端给 `AsyncStorage`。**共享包里只出现接口，不出现平台 API。**

### 1.5 构建方式（这一条不做好，会白折腾一周）

Taro 的 Babel 只处理 `src/`，Metro 不转译 `node_modules` 里的 TS。所以共享包**必须先编译成 JS 再被引用**：

- 每个包用 `tsup` 产出 `dist/index.cjs` + `dist/index.mjs` + `dist/index.d.ts`
- `package.json` 写 `"main"/"module"/"types"` 与 `"exports"`
- 根 `package.json` 用 `turbo` 串联：`dev` 先 `pnpm --filter './packages/*' build`，再起两端
- **绝对不要**让 `apps/*` 直接 `import '../../packages/core/src/xxx.ts'`

`.npmrc` 起点：

```ini
# 保留 pnpm 默认的 isolated 链接（两个 React 版本各自解析，互不污染）
strict-peer-dependencies=false
# Taro 的部分插件用 require 硬找包，补一点提升
public-hoist-pattern[]=*@tarojs/*
public-hoist-pattern[]=*@babel/*
```

**如果 Taro 报"找不到模块"**，按顺序试：① 补 `public-hoist-pattern`；② 在 `apps/miniprogram/.npmrc` 单独设；③ 最后手段是把小程序移出 workspace、单独 `pnpm install`，共享包用 `file:` 链接。**不要在根上开 `node-linker=hoisted`** —— 它会把某一个 React 提到根，另一个 app 就会拿到错的版本，报错往往出现在很莫名其妙的地方。

---

## 2. 小程序这边要改多少

现有 26 个页面（13 客户端 + 13 后台 `admin/*`），逻辑沉重的地方：`pages/booking/index.tsx` 912 行 19 个 state、`admin/user` 656 行 22 个 state。

**不必重写页面，改造顺序按"依赖深度"排：**

| 步骤 | 内容 | 说明 |
|---|---|---|
| 1 | 换 `client/supabase.ts` → `packages/api-client` | 26 个页面都不用动（它们本来就不直接调 `supabase.`，全走 `db/api.ts`），只改 `db/api.ts` 一层 |
| 2 | `db/api.ts` 里的函数逐个搬到 `packages/api-client` | 837 行，先搬纯查询，再搬带业务判断的 |
| 3 | `db/types.ts` → `packages/contracts` | 顺手把 40 字段裁到实际用到的 |
| 4 | 拆 `booking/index.tsx` 的 19 个 state | 抽成 `useBookingForm` hook + `packages/core` 的规则 |
| 5 | 登录改造 | 见 3.3 |

**这一步的性价比最高**：因为现有代码的数据访问已经收敛在 `db/api.ts` 一个文件里，替换后端的成本比看起来低得多。

---

## 3. 后端重写

### 3.1 表结构收敛：31 → 22

- **删掉 9 张平行副本**（`pm_orders` / `pm_coupons` / `pm_schedules` / `pm_profiles` / `pm_sample_images` / `pm_comic_cons` / `pm_equipment` / `pm_delivery_links` / `pm_delivery_messages`），统一进主表
- **删掉 6 个 sync 函数**和那个硬编码 `service_type='正片'`、`guest_count=1` 的触发器
- `pm_account_settings` / `pm_email_codes` / `pm_payment_flows` / `pm_schedule_days` / `pm_service_prices` 保留（商家端确实需要）
- 55 个 SQL 函数 + 11 个 Edge Function 里的业务逻辑，翻成 Service 层方法

### 3.2 选型建议

| 项 | 建议 | 理由 |
|---|---|---|
| 框架 | **Fastify**（或 Express） | 你朋友 0 经验，NestJS 的 decorator/DI 报错对学生极不友好。将来真要 NestJS，controller/service 和 route/handler 是一一对应的，迁起来不难 |
| ORM | **Prisma** | 类型安全、`prisma migrate` 管迁移、`prisma studio` 可视化看数据——对学生调试帮助最大 |
| 校验 | **zod** | 和 `packages/contracts` 用同一份 schema，前后端一套 |
| 鉴权 | **JWT**（`@fastify/jwt`）| 替掉 Supabase auth + RLS |
| 运行 | **PM2** 或 Docker Compose | 2C4G 用 PM2 + nginx 最省事 |

> 如果坚持按六端图用 NestJS 也没问题，但**建议先用 Fastify 把 40 个接口跑通**。你们的目标是"跑起来"，不是"架构好看"。

### 3.3 登录要重新设计（现有实现是拼接的）

现状有 **5 条并存登录路径**：用户名（拼 `xxx@miaoda.com` 假邮箱）、手机号 OTP（无短信服务商）、微信、游客。冷启动就建一个 `guest_*@guest.local` 用户。

新后端建议只留 3 条：

1. **微信一键登录**（主路径）：`wx.login()` → `code` → 后端 `jscode2session` → 拿 `openid` → 签发 JWT。`openid` 已经在旧库 `orders.openid` 里，**老用户靠 openid 静默重建账号，不需要密码**。
2. **手机号 + 验证码**（备份路径）：需要买短信服务（阿里云 ¥0.045/条）。
3. **管理员账号密码**（后台）：bcrypt。旧库 `auth.users` 的密码哈希也是 bcrypt，理论上可迁，但既然用户主要是微信来的，**建议直接重置管理员密码，不迁哈希**。

### 3.4 部署（2C4G 具体配置）

```
nginx（443，TLS 终止 + 反代 127.0.0.1:3000）
  └─ Node（PM2，cluster 模式开 2 个进程）
       └─ MySQL 8（本机，仅监听 127.0.0.1）
```

- MySQL 内存参数（2C4G 必调，否则默认配置容易 OOM）：
  ```ini
  innodb_buffer_pool_size = 512M
  max_connections = 100
  character-set-server = utf8mb4
  collation-server = utf8mb4_0900_ai_ci
  default-time-zone = '+08:00'
  ```
- 小程序只能走 HTTPS，证书用 Let's Encrypt + 自动续期（`certbot --nginx` 一行搞定）
- **每天自动备份**：`mysqldump` + 图片目录打包，异地存一份（这对学生也是一次很好的练习）

### 3.5 MySQL 的真实代价（必须知道）

旧库是 **PostgreSQL**，`database.dump` 是 `pg_dump -Fc` 自定义格式——**`mysql` 命令读不了它**。所以换 MySQL 意味着多一步 ETL：

```
pg_dump 产物 → 恢复到一个临时 PostgreSQL → 导出 CSV → 脚本转换 → 灌进 MySQL
```

好在这批数据的特性让 ETL 不难：

| PG 特性 | 使用量 | 换 MySQL 的影响 |
|---|---|---|
| 枚举类型 | 10 个 | → MySQL `ENUM` 列，直接可用 |
| `jsonb` | 9 列 | → MySQL `JSON`，可用，但查询语法不同 |
| `uuid` | 118 列 | → `CHAR(36)`（Prisma: `String @db.Char(36)`），无痛 |
| 数组类型 | **0** | 无 |
| `CHECK` 约束 | 81 个 | MySQL 8.0.16+ 支持，可用 |
| 金额 | **`integer`，单位是"元"** | ⚠️ 见下 |

**三个迁移地雷**（都会静默出错、没有测试兜底）：

1. **金额单位**：现在 `package_price` 是 `integer`，按 `formatMoney` 输出 `¥1,299` 判断，**单位是元**。新库若改成"分"，必须整体 ×100。**漏一处就是 100 倍金额错误**，而且是出现在收钱的链路上。建议：新库统一 `DECIMAL(10,2)` 或 `INT` 存分，写一个迁移脚本 + 一条对账断言（`sum(旧) * 100 === sum(新)`），跑完立刻核对。
2. **`create_booking_order` 有 4 个重载**：迁移时到底哪一个是线上生效的，必须逐条确认，不能随便挑一个。
3. **时区**：旧库全是 `timestamptz`，MySQL 用 `DATETIME` + `default-time-zone='+08:00'`，迁移脚本里要显式 `AT TIME ZONE 'Asia/Shanghai'`，否则排期时间整体偏 8 小时。

**如果你愿意保留 PostgreSQL，这 3 个地雷里的前两个会直接消失**（`pg_restore` 灌进去就是原样，只剩表合并）。这是一个真实的取舍：**MySQL 换来的是"你更熟"，代价是 3–5 人日的 ETL + 上面三个地雷**。数据只有 1.4 MB，所以两者都可行——但别低估地雷的成本，尤其在你们没有测试的时候。

---

## 4. 阶段路线（每阶段都有验收标准）

| 阶段 | 产出 | 验收标准 | 工时 |
|---|---|---|---|
| **P0 打地基** | monorepo 骨架、4 个共享包、CI（typecheck + lint） | `pnpm dev` 能让小程序和 Expo 同时起来，且共享包改一行两端都生效 | 3–5 人日 |
| **P1 后端骨架** | Prisma schema（22 表）、`/health`、JWT 中间件、建表迁移 | 本地 `prisma migrate` 建库成功，`/health` 返回 DB 连接正常 | 4–6 人日 |
| **P2 后端接口** | 登录、用户、套系、排期、订单、优惠券、成片交付（约 40 个接口）+ 单测 | Postman/curl 跑通全部接口；关键接口（下单/改状态/核销）有单测 | 8–12 人日 |
| **P3 数据迁移** | ETL 脚本 + 对账报告 | 迁移后行数、金额总额、订单状态分布三方对得上（**必须有对账脚本**） | 4–6 人日 |
| **P4 小程序改接** | 换掉 `db/api.ts`，13 个客户端页面跑通 | 在小程序开发者工具里走完"登录→预约→付定金→看订单"全流程 | 6–10 人日 |
| **P5 上线** | 部署、灰度、回滚预案 | 体验版给 5 个人用 3 天无 P0；旧库转只读保留 | 3–5 人日 |
| **P6 后台 + 移动端** | 13 个 admin 页面 + Expo 端改接 | 摄影师能在手机端看到当天订单和排期 | 8–12 人日 |

**合计 36–56 人日**，两人并行 + AI 辅助，**实际日历时间 5–8 周**（不含备案）。

**上线策略**：不要一次性切换。`体验版` → 5 人内测 3 天 → 全量发布。旧的 Supabase **保留只读至少 1 个月**，用来对账和兜底回滚。

---

## 5. 怎么带这位朋友（这一节比技术方案更重要）

### 5.1 他能做 / 不能做

| ✅ 适合给他 | ❌ 不要给他 |
|---|---|
| 后端 CRUD 接口（有明确的输入输出） | 微信支付签名/回调/证书 |
| 写 zod schema（照现有类型写） | 数据库 schema 设计（表合并、字段语义） |
| 写单测（给了模板之后） | 服务器初始化、nginx、证书、部署 |
| 页面样式调整、表单校验 | ETL 迁移脚本 |
| 按清单改 `db/api.ts` 里的函数 | 线上事故排查、回滚决策 |

### 5.2 关键原则：**先让他做后端，不要先让他改前端**

- 后端接口**对错是客观的**（curl 一跑就知道），前端改动**对错是主观的**（"这个交互有点怪"没法验收）。
- 给 0 经验的人做可验证的任务，你能明确说"这个完了"，而不是反复 review 一个页面。
- 推荐他的第一个真实任务：**把 `packages/contracts` 里 5 个 zod schema 写出来 + 对应 5 个单测**。有明确模板，错了测试会红，成就感来得快。

### 5.3 每个任务都给三样东西

1. **一个具体文件路径**（"实现 `apps/server/src/routes/orders.ts` 里的 `GET /orders/:id`"），不要给"做订单模块"。
2. **一个可运行的验收命令**（`curl ...` 或 `pnpm test orders`）。
3. **一个反面参考**（把旧的 `db/api.ts` 里对应的函数贴给他："逻辑在这里，照着判断条件搬，但不要照抄 supabase 的写法"）。

### 5.4 你必须自己守的三件事

1. **微信支付**（签名、回调验签、幂等、金额校验）——资损风险，不能外包。
2. **数据迁移对账**——迁移错一行金额，一个月后才发现。
3. **上线与回滚**——出问题时只有你能决定回不回。

### 5.5 一个现实提醒

0 经验 + 重写 + 上生产，最大的风险不是他写错代码，而是**你们的进度被他卡在"环境搭不起来"上**。对策：**所有环境问题你来解决**（服务器、证书、数据库、Docker），他只在已经跑通的环境里写代码。他的电脑上只需要 `node` + `pnpm` + 微信开发者工具 + 一个能跑的 `pnpm dev`。

---

## 6. 风险清单

| 风险 | 概率 | 对策 |
|---|---|---|
| 备案没下来，后端写完接不上 | **高** | 今天就提交备案；期间用香港临时域名 + 微信开发者工具"不校验域名"本地联调 |
| AppID 不是你的 | 中 | 先去微信公众平台确认主体；不是你的就立刻走迁移/重新注册（新 appid 等于用户重来，越早越好） |
| 两个 React 版本导致 monorepo 依赖地狱 | 中 | 按 1.5 的顺序试；共享包零 React 依赖 |
| 金额单位迁移出错 | 中 | 对账脚本 + 一条断言，跑完立刻核对 |
| 学生卡在环境问题，进度停滞 | **高** | 环境你包，他只写代码 |
| 没有测试，改一处坏三处 | 高 | 只对"抽出来的共享逻辑"和"后端关键接口"写测试，不追求覆盖率 |
| Taro 页面改造量大，超预算 | 中 | 按第 2 节的顺序，先换数据层（页面不用动），再逐页拆巨组件 |
| 微信支付重写出错 | 中 | 最后做，先用沙箱/小额真实订单验证，加金额校验和幂等键 |

---

## 7. 开工前 3 件事（今明两天）

1. **确认小程序 AppID 和微信支付商户号是不是你的**——这决定了整件事是否成立。
2. **提交域名 ICP 备案**（买域名 + 备案 + DNS 指向 2C4G 服务器）。
3. **建 monorepo 骨架**：把两个包搬进 `apps/miniprogram` 和 `apps/mobile`，建 4 个空共享包，让 `pnpm install` 通过、两端能起来。**这一步不写任何业务代码，先把"能同时跑"这件事证明掉。**

第 3 步做完，你对整个改造的把握就有了 70%。
