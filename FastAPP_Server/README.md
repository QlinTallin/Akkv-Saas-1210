# 两小只摄影 —— 自建后端（Node + Express + MySQL）

配套前端：`D:\Saas(DeepSeek)\FastAPP_New`（Taro 小程序）。
接口清单以前端 `src/api/endpoints.ts` 为准，本仓库的 `src/routes/*.ts` 与之逐条对应。

---

## 1. 它是什么

一个**单进程 Node 服务 + 一个 MySQL 库**，跑在一台 2C4G 的机器上，前面用 nginx 做反向代理。
没有 Redis、没有 Docker、没有 ORM —— 这三样现在都不需要，理由写在最后的「为什么这么选」里。

```
小程序 ──HTTPS──▶ nginx :443 ──▶ Node :3000 ──▶ MySQL :3306（只监听 127.0.0.1）
                     │
                     └── /uploads/ 静态图片
```

技术栈：Node 20+ · Express 4 · MySQL 8 · zod 校验 · mysql2（手写 SQL）· jsonwebtoken · multer。

---

## 2. 三分钟跑起来（本机）

```bash
cd FastAPP_Server
cp .env.example .env          # 然后改 DB_PASSWORD / JWT_SECRET
npm install
npm test                      # 纯函数测试，不连数据库，先跑这个确认没写坏

npm run db:create             # 建库
npm run db:migrate            # 建表（22 张）
npm run db:seed               # 灌初始内容（套餐/客片/品牌/文案/配置）

npm run dev                   # 开发模式，改代码自动重启
# 另开一个窗口：
curl http://127.0.0.1:3000/api/site/health
```

看到 `{"data":{"ok":true,...}}` 就说明「Node → MySQL」这条链路通了。

> 只用 `npm run dev` 时不需要 `npm run build`。上线才需要 `npm run build && npm start`。

---

## 3. 内网测试：能不能用 192.168.100.1

**能，但要分清「谁在访问」。** 这是最容易白折腾一天的地方，先说结论：

| 场景 | 能不能用 `http://192.168.100.1:3000` | 需要做什么 |
|---|---|---|
| 微信开发者工具（电脑） | ✅ 能 | 详情 → 本地设置 → 勾选**「不校验合法域名、web-view、TLS 版本以及 HTTPS 证书」** |
| 手机真机预览/调试 | ✅ 能 | 手机和网关在**同一内网**；预览时点右上角「…」→「开发调试」 |
| 手机体验版/正式版 | ❌ 不能 | 必须是 **https + 已备案域名 + 不能带端口** |
| 小程序提审 | ❌ 不能 | 同上，且要在小程序后台配「request 合法域名」 |

所以正确的用法是：**内网用 IP 打通全流程，上线前换成备案域名，只改一行配置。**

小程序端要改的就两个值（`FastAPP_New/.env`）：

```ini
TARO_APP_API_BASE=http://192.168.100.1:3000
TARO_APP_USE_MOCK=0
```

改完 `npm run dev` 重新编译，开发者工具里"清除缓存 → 全部清除"再看。

### 内网还需要确认的四件事

1. **网关上的 Node 要监听 0.0.0.0**（`.env` 里 `HOST=0.0.0.0`），只监听 `127.0.0.1` 的话只有网关自己能访问。
2. **防火墙放行 3000**：
   - Linux：`ufw allow 3000/tcp` 或 `firewall-cmd --add-port=3000/tcp --permanent && firewall-cmd --reload`
   - Windows：`New-NetFirewallRule -DisplayName "fastapp" -Direction Inbound -LocalPort 3000 -Protocol TCP -Action Allow`
3. **MySQL 不要对外**：`bind-address = 127.0.0.1`（默认就是），只让 Node 本机连。
4. **确认能从手机访问**：手机浏览器打开 `http://192.168.100.1:3000/api/site/health`，能返回 JSON 就通了。打不开就别急着调小程序，先解决网络。

### 内网期间怎么测"支付"

没有微信支付商户号时，`POST /api/orders/:id/pay` 会返回 **503 + `PAY_NOT_CONFIGURED`**（不会返回假参数骗你）。

这是故意的：假参数会让小程序调起支付后失败，用户以为"付了没成功"，比直接报错难查得多。

内网阶段的正确流程：

```
客户下单 → 商家端调 PATCH /api/admin/orders/:id { action: "confirm_offline_payment", stage: "deposit" }
        → 订单变成 waiting_shoot（已付定金）
```

商家端接口需要商家账号，先建一个：

```bash
npm run admin:create -- --phone 17333537970 --role admin
```

---

## 4. 接口（25 个 + 商家后台第二批 15 个）

约定：

- 前缀 `/api`，成功 `200 → { data, meta? }`，失败 `4xx/5xx → { message, code }`
- 需要登录的接口带 `Authorization: Bearer <token>`
- **金额一律「分」的整数**；日期 `YYYY-MM-DD`；时段 `HH:mm`

| 方法 | 路径 | 说明 | 鉴权 |
|---|---|---|---|
| POST | `/api/auth/wechat-login` | 微信 code 换 token | 否 |
| POST | `/api/auth/phone-code` | 发验证码（开发模式回显 devCode） | 否 |
| POST | `/api/auth/phone-login` | 手机号 + 验证码登录 | 否 |
| POST | `/api/auth/guest` | 游客登录 | 否 |
| GET | `/api/auth/me` | 当前用户 | 是 |
| POST | `/api/bind-phone` | 绑定手机号 | 是 |
| GET | `/api/site` | 首页聚合（内容 + 运营配置） | 否 |
| GET | `/api/schedules?month=&photographer=` | 月度档期 | 否 |
| GET | `/api/coupons` | 可领 + 我的 | 是 |
| POST | `/api/coupons/:id/claim` | 领券 | 是 |
| POST | `/api/coupons/redeem` | CDK 核销 | 是 |
| GET | `/api/orders?status=` | 我的订单 | 是 |
| POST | `/api/orders` | 下单 | 是 |
| GET | `/api/orders/:id` | 订单详情 | 是 |
| PATCH | `/api/orders/:id` | 改备注 / 取消 | 是 |
| POST | `/api/orders/:id/pay` | 取支付参数 | 是 |
| POST | `/api/orders/:id/retouch-confirm` | 确认试修图 | 是 |
| POST | `/api/feedback` | 意见反馈 | 是 |
| POST | `/api/upload` | 上传图片（字段名 `file`，直接返回 URL 字符串） | 是 |
| GET | `/api/notices` | 公告 | 否 |
| GET | `/api/equipment` | 设备全量 | 否 |
| GET | `/api/admin/orders?date=&status=` | 商家看单 | 商家 |
| PATCH | `/api/admin/orders/:id` | 商家改单（动作见下） | 商家 |
| GET | `/api/admin/schedules?month=&photographer=` | 商家排期 | 商家 |
| GET/POST/DELETE | `/api/admin/photos` | 客片管理 | 商家 |
| POST | `/api/pay/notify` | 微信支付回调 | 验签 |

商家后台第二批（优惠券发券、内容维护、看板、排期开关）：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/coupons` | 券模板列表（含领取/核销/券码统计） |
| POST | `/api/admin/coupons` | 新建券模板 |
| PATCH | `/api/admin/coupons/:id` | 上架/下架、改库存、延长有效期 |
| GET | `/api/admin/coupons/:id/codes` | 该券的券码（最多 200 个） |
| POST | `/api/admin/coupons/:id/codes` | 批量生成券码（`count` 1–500、`prefix`） |
| POST | `/api/admin/coupons/:id/grant` | 手工发一张给指定手机号 |
| GET | `/api/admin/content` | 套餐/漫展/公告/设备/品牌全量（含已下架） |
| PATCH | `/api/admin/content/packages/:id` | 改价格、时长、缓冲、精修张数、上下架 |
| POST/PATCH/DELETE | `/api/admin/content/comic-cons` | 漫展计划增删改 |
| POST/PATCH/DELETE | `/api/admin/content/notices` | 公告增删改 |
| POST/PATCH/DELETE | `/api/admin/content/equipment` | 设备台账增删改 |
| POST/DELETE | `/api/admin/content/partners` | 品牌新增/删除（有客片时会拒绝删除） |
| PUT | `/api/admin/content/text/:key` | 覆盖一段长文本（如预约须知） |
| GET | `/api/admin/stats?from=&to=` | 看板：应收/实收/客单价/按天/按人/按套系/按状态 |
| PUT | `/api/admin/schedule-day` | 标记某天休息或恢复（`force` 可越过"有未完成订单"的拦截） |

商家动作（`PATCH /api/admin/orders/:id` 的 `action`）：

| action | 前置状态 | 结果 |
|---|---|---|
| `confirm_offline_payment` | `pending_deposit` / `pending_balance` | 线下收款，推进状态 |
| `mark_shot` | `waiting_shoot` | → `waiting_retouch` |
| `upload_retouch` | `waiting_retouch` | → `retouch_review`（需 `images`） |
| `send_delivery` | `pending_balance` | → `delivered`（需 `downloadUrl`，且尾款已清） |
| `reschedule` | 非终态 | 改日期时段（需 `date`/`slotStart`/`slotEnd`） |
| `cancel` | 非终态 | → `cancelled`（退券、放时段） |

---

## 5. 目录

```
FastAPP_Server/
├── sql/
│   ├── 001_schema.sql        # 22 张表
│   └── 002_seed.sql          # 初始内容（幂等）
├── scripts/
│   ├── create-db.ts          # 建库
│   ├── migrate.ts            # 按序执行 sql/*.sql，记录在 schema_migrations
│   ├── seed.ts               # 重灌 seed
│   └── create-admin.ts       # 建商家账号
├── src/
│   ├── index.ts              # 入口：中间件 + 路由挂载 + 优雅退出
│   ├── config.ts             # .env → 配置对象；生产环境缺配置直接启动失败
│   ├── db.ts                 # 连接池 + query/one/exec/tx（全部 SQL 走这里）
│   ├── http.ts               # 统一响应 / ApiError / async 包裹 / 错误翻译
│   ├── auth.ts               # JWT 签发与校验、requireAuth / requireMerchant
│   ├── lib/
│   │   ├── id.ts             # 26 位有序 id、订单号、验证码
│   │   ├── time.ts           # 一律按 Asia/Shanghai 算，避免差 8 小时
│   │   ├── money.ts          # 金额与优惠（服务端唯一一份）
│   │   ├── mappers.ts        # 数据库行 → camelCase API 形状
│   │   ├── order-status.ts   # 七态状态机：谁能把订单推到哪一步
│   │   ├── wechat.ts         # jscode2session
│   │   └── wxpay.ts          # v3 下单 / 支付参数 / 回调解密与验签
│   ├── services/schedule.ts  # 排期按需生成 + 占位/释放
│   └── routes/               # auth / site / schedules / coupons / orders / admin / pay / misc
└── deploy/
    ├── nginx.conf            # 反向代理 + 静态 + 限流
    └── ecosystem.config.cjs  # PM2
```

---

## 6. 上线（2C4G）

```bash
# 1. 依赖与构建
npm ci --omit=dev && npm run build

# 2. MySQL 基本调优（/etc/mysql/my.cnf）
#    innodb_buffer_pool_size = 512M      # 2C4G 机器给 512M，别把内存吃满
#    max_connections = 100
#    default-time-zone = '+08:00'
#    character-set-server = utf8mb4

# 3. Node 进程
npm i -g pm2
mkdir -p logs
pm2 start deploy/ecosystem.config.cjs --env production
pm2 save && pm2 startup

# 4. nginx（完整主配置，直接用 nginx.conf 覆盖，别放 conf.d 片段）
cp deploy/nginx.conf /etc/nginx/nginx.conf
nginx -t && systemctl reload nginx
#    没有 docker / 本机 nginx 时可先跑静态检查：
#    node deploy/check-nginx-config.mjs --no-real

# 5. HTTPS（必须，小程序不认 http）
certbot --nginx -d api.你的域名.com

# 6. 自检
curl https://api.你的域名.com/api/site/health
```

**每天备份**（放 crontab，异地存一份）：

```bash
0 3 * * * mysqldump -u fastapp -p'密码' --single-transaction fastapp | gzip > /backup/fastapp-$(date +\%F).sql.gz
```

---

## 6.5 用 Docker 部署（推荐：网关上跑，一条命令卸载）

**为什么用它**：MySQL 密码、时区、Node 版本、依赖目录全在镜像里，网关上只多两个容器；不想要了 `docker compose down -v`，宿主机不留任何残留——这比"装了一台 MySQL 再卸"干净得多。

```bash
cd FastAPP_Server
cp .env.docker.example .env      # 改 JWT_SECRET 与 DB_PASSWORD（不改会拒绝启动）
docker compose up -d --build     # 起 MySQL + API
docker compose logs -f api       # 看迁移与启动日志
curl http://192.168.100.1:3000/api/site/health
```

首次启动会自动做三件事（见 `docker/entrypoint.sh`）：等库就绪 → `db:migrate`（已执行的文件跳过）→ `SEED_ON_START=1` 时灌演示数据。**所以不需要你在宿主机装 MySQL，也不用手工 source 那些 sql 文件**——`003_tenancy.sql` 里有存储过程，mysql 命令行跑不了，只能由 Node 整段执行，这也是迁移放进容器入口的原因。

| 端口 | 用途 |
| --- | --- |
| `3000` | API（小程序、安卓、后台都指这里） |
| `db` | **不映射到宿主机**，只在容器内网可达 |
| `8080/8443` | 可选：`docker compose --profile web up -d` 起容器内 nginx |

### 常用命令

```bash
docker compose ps                       # 状态
docker compose logs -f api              # 应用日志
docker compose exec db mysql -u"$DB_USER" -p"$DB_PASSWORD" "$DB_NAME"   # 进库
docker compose exec db sh -c 'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" fastapp' > backup.sql
docker compose restart api              # 改完 .env 后重启
docker compose down                     # 停（数据留着）
docker compose down -v                  # 卸载：容器 + 数据库卷 + 图片卷 全删
```

### 三个必须知道的点

1. **`DEV_LOGIN=1` 是内网测试用的**：验证码固定 1234，任何人知道手机号就能登录。所以生产环境必须 `DEV_LOGIN=0`，并且把 `ALLOW_DEV_LOGIN` 一起删掉（代码里双重开关，只有显式放行才会启动，启动日志会一直警告）。
2. **`PUBLIC_BASE` 要写对**：它决定上传图片返回的 URL。内网写 `http://192.168.100.1:3000`，上线写 `https://api.你的域名`。写错的典型现象是"图片上传成功但打不开"。
3. **数据在卷里，不在目录里**：`dbdata` 与 `uploads` 两个命名卷。备份用上面的 mysqldump 命令，别指望 `cp -r` 宿主机目录。

### 换对象存储 / 换域名

只改 `.env` 再 `docker compose up -d`：`STORAGE_DRIVER=s3` + 五个 S3_ 变量（见第 7 节）。镜像不用重建，卷里的历史图片也不用搬。

## 7. 图片存储：本地盘还是对象存储

代码里已经抽象好了，切换只改 `.env` 的 `STORAGE_DRIVER`，业务代码一行不动：

| | local | s3 |
|---|---|---|
| 文件在哪 | 服务器 `uploads/` | 阿里云 OSS / 腾讯云 COS / R2 / MinIO |
| 扩容 | 加磁盘、迁目录 | 改配置，跟服务器磁盘无关 |
| 直传（客户端直传桶） | ✗ | ✓ `POST /api/upload/presign` |
| 缩略图 | ✗（只能原图） | ✓ `?x-oss-process=image/resize,w_480` |

对象键规则：`{tenant}/{用途}/{年}/{月}/{id}.{ext}`，用途是 photos / retouch / delivery / avatars / misc。
带租户前缀是为了以后按工作室统计用量、整租户导出或删除——一条前缀操作就能完成。

### 开通 OSS 的六步

1. 建 Bucket：**地域与 ECS 相同**（北京），读写权限**公共读**（图片要给所有客户看）
2. 建 RAM 子账号，只授 `oss:PutObject` / `oss:DeleteObject` / `oss:GetObject`，拿它的 AccessKey（**不要用主账号 AK**）
3. `.env` 改四处：`STORAGE_DRIVER=s3`、`S3_ENDPOINT`（**用内网 endpoint** `oss-cn-beijing-internal.aliyuncs.com`，ECS 传图不花公网流量费）、`S3_BUCKET`、`S3_PUBLIC_BASE`（桶的公网域名，客户从这下载）
4. 重启 Node，启动日志里会打印 `图片存储 对象存储 xxx`
5. 传一张图，看返回的 URL 是不是 `https://桶名.oss-cn-beijing.aliyuncs.com/t-default/...`
6. 旧的 `uploads/` 目录可以先留着，确认新图都进桶之后再删（删之前先备份）

> 私有文件（比如成片）不要放公共读桶，用 `storage.url(key,{expiresIn:3600})` 拿签名地址。

## 8. 为什么这么选

**Express 而不是 NestJS。** 现在只有 25 个接口，Express 的「一个路由一个函数」更好读，出了错堆栈也短。等接口上到 60+ 再迁 NestJS，那时你才知道 DI 和模块化解决的是什么问题——现在学只会背装饰器。

**手写 SQL 而不是 Prisma。** 这座系统最难的部分是订单状态与金额，不是 CRUD。手写 SQL 让你必须看懂「为什么这里要 `FOR UPDATE`」。迁移到 Prisma 是后面一周的事，理解事务不是。

**不加 Redis。** 验证码存在 `phone_codes` 表里，5 分钟过期、5 次尝试上限，单机完全够。真要加 Redis，是这三个场景之一出现了：①接口被刷要限流 ②订单列表读得多要缓存 ③要跑定时任务队列。现在都没有。

**金额用「分」。** 老系统用「元」的 integer，导致前端 ÷100、后端 ×100 各自为政，同一单在两端显示不同金额。现在全链路只有一种单位，`formatMoney` 只在渲染那一层出现。

**订单只有一个状态字段。** 老系统 6 个布尔 + 6 个触发器互相覆盖，`00011` 那条迁移把 `location_type` 硬编码成 `'outdoor'`，商家端录的场地全丢。现在状态是 7 值枚举 + 一张 `TRANSITIONS` 表，非法迁移直接 409。

**支付回调必须验签 + 对金额 + 幂等。** 老系统的回调只解密不验签、金额不符只 `console.error`、没有幂等键——任何人 POST 一下就能把订单改成"已付"。这里三件事都在 `src/routes/pay.ts` 里显式写着。

---

## 9. 下一步

1. 先在内网把「下单 → 商家确认线下收款 → 拍摄 → 上传试修 → 客户确认 → 订单交付」这条链路走通（这个过程能暴露 80% 的设计问题）。
2. 拿微信支付商户号，配 `.env` 里 `WXPAY_*` 五个值 + 平台证书，把在线支付接上。
3. 老数据迁移：Supabase 的 `database.dump` 是 `PGDMP` 格式，需要「临时 PG → CSV → 转换 → 灌入」，金额要 ×100，时区要显式 `AT TIME ZONE 'Asia/Shanghai'`。
4. 补测试：`tests/money.test.ts` 已经覆盖了金额、定金、优惠券、状态机四件最容易出错的事（`npm test`）。接下来加接口级测试——用 `node --test` + 一个测试库，跑「下单 → 付款 → 交付」全链路。

---

## 10. 常见问题

**`ECONNREFUSED` / `DB_DOWN`** — MySQL 没启动，或 `.env` 里 `DB_PASSWORD` 不对。先 `mysql -u fastapp -p` 手动连一次。

**`ER_NOT_SUPPORTED_AUTH_MODE`** — MySQL 8 的 `caching_sha2_password` 与老客户端不兼容，改用户插件：
`ALTER USER 'fastapp'@'%' IDENTIFIED WITH mysql_native_password BY '密码';`

**改完 `.env` 不生效** — `dotenv` 只在进程启动时读一次，`pm2 restart fastapp-api`。

**小程序报「域名不在合法域名列表」** — 内网 IP 无法加入合法域名。开发者工具勾「不校验合法域名」，或用备案域名。

**上传的图片打不开** — 检查 `.env` 的 `PUBLIC_BASE` 是否是手机能访问的地址（不能是 `127.0.0.1`）。

---

## 11. 小程序 H5 预览（后台右栏那个手机框）

后台「小程序内容」页右边有一个手机框，里面是**真的小程序页面**（Taro 打的 H5 包），不是截图也不是仿的静态页面。改动草稿后点框右上角「刷新」，看到的就是客户改完之后的样子。

原理：H5 包放在本项目的 `public/preview/`，由 `/static` 挂载对外；后台 iframe 打开
`/static/preview/index.html?pt=<后台 token>`，H5 用这个 token 再请求一次
`/api/admin/content/draft`，把草稿叠到已发布数据上（没有 `pt` 或没有草稿时，就是线上数据）。

**重新生成 H5 包**（改了小程序页面才需要）：

```bash
cd ../FastAPP_New
npm run build:h5                 # 产物在 dist-h5/（publicPath 已配成 /static/preview/）
rm -rf ../FastAPP_Server/public/preview && mkdir -p ../FastAPP_Server/public/preview
cp -r dist-h5/. ../FastAPP_Server/public/preview/
```

然后重新打镜像部署（`COPY public ./public` 已在 Dockerfile 里）。只更新 H5 时也可以直接
把 `public/preview` 拷到 NAS 的 `fastapp/public/preview`，再 `docker compose restart api`。

**注意**：预览里的接口地址来自 `FastAPP_New/.env` 的 `TARO_APP_API_BASE`，所以 H5 包必须在
指向 NAS（`http://192.168.100.249:3000`）的配置下构建，否则预览框里会报连不上。

**已知限制**：预览登录态是后台的 token，所以「我的」页显示的是后台账号；下单、支付这类
写操作在预览里请勿点击（会真的写库）。要做成"演示模式"需要再加一层只读开关。
