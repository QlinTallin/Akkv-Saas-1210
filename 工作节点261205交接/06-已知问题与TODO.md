# 06 · 已知问题与 TODO

> 原则：**能复现的写清复现路径，不能复现的标"未确认"并给出依据文件**。本清单来自：`文档/待开发清单-2026-12-03.md`、`文档/QTNA-决策登记.md`（O 列表）、`文档/PS插件安装说明.md`（真机未验项）、以及本次审读代码时发现但**未在文档中登记**的风险。

## 1. 一句话风险图

- 功能面：**三端"写完未验"**（小程序/安卓/桌面都是 take-from-清单 状态），后端是相对最成熟的。
- 验证面：**没有任何接口级自动化测试**；PS/LR 插件在真实 Adobe 主机上"多半路径未端到端验证"。
- 数据面：多租户**只做了半套**（表结构/平台 API 有，业务表普遍缺 tenant_id）；DB 级外键几乎为零。
- 运维面：H5 预览需手动重建+拷贝；S3 驱动写了但**从未真开**；UPIA 安装未验证。

## 2. P0（会直接卡住"能不能交付给客户用"）

| # | 问题 | 依据 | 影响 | 建议动作 |
|---|---|---|---|---|
| P0-1 | 小程序「选图」页与「修改意见」页**未实现**（后端 `order_selections` 表、`/orders/:id/feedback` 已就绪） | 决策登记 O-09；待开发清单 | 八态里 `selecting` 与 `retouch_review` 的客户闭环缺一半，客户只能靠微信说改哪张 | 按 D-55 实现：满屏水印、禁长按保存、选中计数回传 |
| P0-2 | 三端均"写完未 debug"，桌面端 0.6.9 **未打包发布**（2026-12-05 已出 0.6.10 安全加固包 `发布包/01-桌面端/桌面端-两小只摄影-0.6.10-安全加固.exe`，但只做了启动/壁纸/接口实测，**未按真实订单走完整流程**） | 决策登记 §七；待开发清单 | 没有经过全流程验证的可交付安装包（`发布包/` 其余是历史版本） | 一键出包 + 真机走一单全流程 |
| P0-3 | Photoshop UXP 真机关键路径**未验证**：`app.activeDocument` 读取、UXP 内 fetch 是否放行、文件桥真实往返、缩略图生成、10 秒 0 DOM 变更、localStorage、剪贴板、面板拖拽、32×32 按钮截断 | `文档/PS插件安装说明.md:204` 原文自述"Chromium 回归全绿不代表 UXP 真机全绿" | 面板可能"装上但不能用"，而开发机无法复现 | 在有 PS 的机器上按文档 §8 检查表逐项打勾 |
| P0-4 | `安装PS插件.bat`/`.ccx` 走 Adobe UPIA 安装**未端到端验证**（无 Adobe 签名时 UPIA 可能直接拒绝） | PS安装说明 §安装三法；文档自述未验证 | 客户装不上，只能手动拷目录 | 用干净机器试 .ccx + 手动安装两条路 |
| P0-5 | 微信支付链路（`/api/pay/notify` 验签+解密、真实下单、退款）在沙箱/生产**均未验证记录** | 代码有 `pay.ts`/`lib/wxpay.ts`，文档无成功回执证据（未确认） | 收不了真钱/回调失败导致订单卡在待付 | 微信支付沙箱跑一遍定金+尾款+退款 |

## 3. P1（影响可靠性/可维护性，尽量上线前解决）

| # | 问题 | 依据 | 说明 |
|---|---|---|---|
| P1-1 | **无接口集成测试**：`tests/` 只有 5 个单元测试文件（money/plans/plugin/slots/storage），**没有路由级/HTTP 级测试**；未见 CI 配置（未确认是否有外部流水线） | 目录观察 + `package.json` 的 `test` 脚本只跑 `tests/*.test.ts` | 126 条路由无回归保护；本次交接用脚本做了"路由存在性"核对，但**不测行为**。2026-12-05 已补 `tests/security.test.ts`（安全回归：SSRF/devLogin 默认关/权限默认拒绝/越权/补录 `user_id`/上传魔数/游客拦截/预览码/限流），路由级 HTTP 测试仍无 |
| P1-2 | `pending_balance` 语义双轨：状态是一套，金额字段（`balance_amount`/`paid_amount`/`payments.stage`）是另一套，**没有"尾款已付"独立标记** | `sql/001_schema.sql` + `orders.ts:308` + `admin.ts:148` 交叉读 | 判断尾款结清要靠 payments 或 `paid_amount>=total_amount`，两处实现不一致的风险真实存在 |
| P1-3 | 配额只接了 **orders_per_month / 例图数** 等两项；**员工数、存储 GB 未接闸门** | 决策登记 O-08 原文"员工靠脚本创建、存储上限等 S3 再拦" | 超限不拦=套餐形同虚设；平台改额度只影响展示 |
| P1-4 | 多租户**半套**：`tenants/tenant_plans/usage_counters` 有，但 `orders/users/packages/...` 普遍无 `tenant_id` | `sql/*.sql` 字段清单 | 现在只能"一套部署一个租户"；SaaS 售卖前必须补列+回填+所有查询加过滤（大改） |
| P1-5 | DB 级外键仅 2 条（`order_selections`、`comic_media`），其余逻辑关联 | `sql/*.sql` | 删单/删用户可能留孤儿数据；`orders.coupon_id`、`orders.package_id` 等无约束 |
| P1-6 | H5 预览需**手动重建 + 拷贝**到 `FastAPP_Server/public/preview` 后 restart api | 07 启动命令 + 部署文档 | 忘记就预览旧版本；`public` 是挂载卷所以不用重建镜像，但流程没自动化 |
| P1-7 | 文件桥只支持 **GET**、200ms 轮询、依赖 `LOCALAPPDATA` | `src-tauri/src/plugin_bridge.rs` | 插件无法通过桥做写操作（上传/确认只能回桌面端），无 `LOCALAPPDATA` 的机器桥不可用 |
| P1-8 | 八态枚举/文案三端**手工同步**（后端 `order-status.ts`、console `ui.tsx`、merchant `lib/order-status.ts`、小程序 constants） | 各端文件 | 改状态必漏一处，类型不跨端共享 |
| P1-9 | `.env` 已知在仓库根/后端目录存在（本次**未读取、未写入、未纳入快照**），部署靠手工复制 `.env.docker.example` | 交接硬约束 + 08 审计指南 | 泄露风险取决于仓库权限；生产默认 `JWT_SECRET` 会拒启动（`config.ts` 已防）；2026-12-05 已把 `DEV_LOGIN`/`ALLOW_DEV_LOGIN` 默认改为 0（`.env.example`、`.env.docker.example`、`docker-compose.yml`），本地开发须在 `.env` 显式写 `DEV_LOGIN=1` |
| P1-10 | **2026-12-05 安全审计修复（已修，留档）**：`order_files.url` 可写任意 URL 且 `/orders/:id/export` 直接 `fetch`（SSRF）；`devLogin` 默认开；`permGuard` 写了没挂、未登记写操作默认放行；补录订单 `INSERT` 把 `user_id` 写成操作人自己；上传只信 mimetype；presign 的 `tenant` 前端可传；`/auth/guest` 无 IP 限流；`optionalAuth`/预览 token 不校验 `disabled`；预览 token 长效可复用 | 2026-12-05 静态审计；修复见 `src/lib/net.ts`、`permGuard.ts`、`auth.ts`、`routes/admin.ts`、`routes/preview.ts`、`tests/security.test.ts` | **已修**：写入按同源/存储公开前缀白名单，拒 `file://`/`data:`/内网地址；导出优先 `storage().read()`，`fetch` 仅 S3 兜底且逐跳校验解析目标 IP（放行本服务自身 origin）；`devLogin` 默认 0，平台登录同 phone 5 次失败锁 5 分钟；`app.use('/api/admin', requireAuth, requireMerchant, permByPath)` 默认拒未登记写操作，补 `PUT /admin/windows`、`POST /admin/orders` 归属校验，`GET /admin/stats` 需 `finance:read`；补录 `user_id` 改用 `resolveOrderOwner().userId`；上传按文件头魔数识别、游客禁传；presign 的 `tenant` 由登录态决定；新增 `POST /api/preview/session` 发 5 分钟一次性 code、`/preview/page?code=` 用后即焚；游客禁止下单/上传/看自己订单（403 `LOGIN_REQUIRED`，先绑手机号），浏览接口保持开放。剩余：HTTPS 强制（产品暂缓）、小程序「游客直接下单」兜底与 Console 预览 `?token=` 旧参（后端已保留兼容） |
| P1-11 | **2026-12-05 桌面端安全审计修复（已修，留档）**：Tauri `csp: null`（CSP 全关，等于没有前端注入防护）；`assetProtocol.scope: ["**"]`（asset 协议全盘可读）；`free_bytes` 把前端盘符拼进 `powershell -Command "(Get-PSDrive -Name {}).Free"`（命令注入）；插件桥 `origin_ok` 用 `starts_with("http://127.0.0.1")`（`http://127.0.0.1.attacker.com` 可绕过）；本机文件服务 `Access-Control-Allow-Origin: *` 且不校验 Host（任意网页可跨域读本机文件） | 2026-12-05 静态审计；修复见 `FastAPP_Console/src-tauri/tauri.conf.json`、`src-tauri/src/main.rs`、`plugin_bridge.rs`、`we_fileserve.rs`、`we_scan.rs` | **已修（0.6.10，实测见下）**：① CSP 改严格策略（`default-src 'self'`，`script-src 'self'`，`style-src 'self' 'unsafe-inline'`，asset/`127.0.0.1`/后端 origin 按需放行），实测应用启动正常、图片/视频/scene/web 四类壁纸均正常渲染、后端接口 200、`securitypolicyviolation` 为空；② asset scope 默认只放行 `$LOCALDATA/QTNA/**`，启动与「重新扫描」时对扫描到的 Steam 库目录运行时 `asset_protocol_scope().allow_directory()`，实测壁纸库（D 盘）可读而 `C:\Windows\...` 被拒；③ `free_bytes` 改用 Win32 `GetDiskFreeSpaceExW`，盘符必须形如 `^[A-Za-z]:`，不再调用任何命令行；④ `origin_ok` 解析 URL 精确比对 host+端口（仅 127.0.0.1/localhost 与 17321–17329），实测 lookalike origin 403；⑤ `we_fileserve` 校验 Host 为 127.0.0.1/localhost、ACAO 只回显白名单 origin、OPTIONS 同限、并发上限 8，实测非法 Host/Origin 403。**权衡项**：严格 `script-src 'self'` 不含 `'unsafe-eval'`，带 JS 脚本的 WE 场景壁纸会被 CSP 拦（内置 arsenal 场景实测正常出帧，脚本型场景如需支持再评估 `'unsafe-eval'`） |
| P1-12 | **2026-12-05 安卓端安全审计修复（已修，留档）**：JWT 明文存 AsyncStorage | 2026-12-05 静态审计；修复见 `FastAPP_Merchant/src/lib/storage.ts`、`src/auth/AuthProvider.tsx`、`package.json` | **已修**：改用 `expo-secure-store`（55.0.18）；SecureStore 不可用时回退 AsyncStorage 并打 warning；启动时把旧明文 token 迁移进 SecureStore 并删明文；读取 token 失败按登出处理（`clearSession()` + `setUser(null)`）。`tsc --noEmit` 通过；**剩余**：SecureStore 读写未在安卓真机验证 |

## 4. P2（体验/整洁，可排期）

| # | 问题 | 依据 |
|---|---|---|
| P2-1 | 平台管理端**只有 API 没有前端**（任务书叫"四端"，实际平台层无 UI） | `platform.ts` 9 条路由 + 仓库无平台页面 |
| P2-2 | Lightroom 插件"按文件名匹配"是命门，文件名一改就漏；退化为按拍摄时间+序号匹配（文档提到，代码是否已实现**未确认**） | 决策登记 §10；`plugin/lr/*.lua` |
| P2-3 | 交付网盘链接无"到期前 30 天提醒 / 续期 / 删除"实现（D-32 承诺） | 决策登记 D-32；代码中未见定时任务 |
| P2-4 | 开通向导（7 步）未实现（O-05），SaaS 售卖链路缺失 | 决策登记 O-05 |
| P2-5 | `update.sh` 迁移失败后**不会自动重启 db 重试**（12-01 那次 168 卡死的教训，登记为 O-09 待做） | 决策登记 O-09 |
| P2-6 | 备份导入（`/api/admin/backup/import`）是危险操作，无二次确认/事务回滚说明（未确认实现细节） | `backup.ts` |
| P2-7 | 若干页面文件未挂路由（`Studio`/`BusinessRules` 作为子面板），`kitchen-sink` 开发页随小程序发布 | `App.tsx`、`app.config.ts` |
| P2-8 | 仓库含 `归档/`、`发布包/`、大量 `*.log`、`node_modules` 级体积；本次快照已排除，但仓库本身未清理 | 目录观察 |

## 5. 明确"未确认"的事项（不做结论）

1. 小程序 H5 预览是否与 weapp 版行为一致（只在桌面右栏 iframe 用过，未做 diff 验证）。
2. 安卓端 Expo 55 + RN 0.83 的 EAS 出包是否成功（无构建日志证据）。
3. 数据库在 NAS 上的实际容量增长与备份恢复演练（`deploy/backup.sh` 存在，但无恢复验证记录）。
4. SMTP/短信通道是否真实接通（`phone_codes` 表 + `DEV_SMS_CODE`，生产谁在发码未确认）。
5. `docs/` 里部分文档与代码的同步度（如《代码审查与六端架构改造评估》针对旧 Supabase 系统，不是当前代码）。
6. 并发下单防超卖：代码用事务 + 条件更新（`bookSlot`），但**未压测**，唯一键是否覆盖所有竞态未确认。
7. 平台 `limits/validate` 与实际下单路由的联动是否完整（只看到路由存在，未见全链路调用证据）。

## 6. TODO（按"下一版必做"排序，建议直接进 issue）

1. 小程序选图页 + 修改意见页（P0-1）。
2. 三端各跑一单全流程并出包：桌面 NSIS / 小程序体验版 / EAS apk（P0-2）。
3. PS UXP 真机检查表逐项验证 + UPIA 安装验证（P0-3/4）。
4. 微信支付沙箱全链路（P0-5）。
5. 加最小接口冒烟测试（对 126 条路由的读写各 N 条，CI 跑）。
6. 统一尾款结清判定，落一个 `balance_paid_at` 字段或明确"以 payments 为准"（P1-2）。
7. 员工数/存储配额接闸门（O-08）。
8. H5 预览构建自动化（`build:h5` 后 postbuild 拷 public/preview）。
9. 八态枚举代码生成（一份 JSON → 三端 + 后端常量）。
10. 平台管理端最小 UI（租户列表/套餐/用量，只读优先）。
11. 交付链接到期提醒（定时任务 + 通知）。
12. 补租户维度：先给 `orders/users/packages/photos/equipment` 加 `tenant_id` 并回填，再逐步收紧查询（大工程，单独立项）。
