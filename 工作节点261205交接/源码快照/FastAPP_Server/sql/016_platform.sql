-- 016 平台层：平台账号、用量计数、审计、租户版本
--
-- 为什么版本信息放在单独的 tenant_plans 而不是给 tenants 加列：
--   第一版 016 用存储过程 + information_schema 判断给 tenants 加了 limits / trial_ends_at，
--   MySQL 8.0.46 直接报 `Got error 168 - 'Unknown (generic) error from engine' from storage engine`
--   —— 在这个 NAS 的容器里，ENUM 列 + ALTER 的组合不稳定。
--   与其和引擎打架，不如把"计费状态"从"租户身份"里拆出来：tenants 只留 id/name/status，
--   版本、额度、试用期进 tenant_plans 一张一行的表。这也是更常见的做法（billing 单独一张表）。
--
-- 全部 CREATE TABLE IF NOT EXISTS + INSERT ... ON DUPLICATE KEY UPDATE，可重复执行，
-- 即使这一版之前失败过一半，重跑也不会报"已经存在"。

-- ------------------------------------------------------------
-- 平台账号：我们自己的人。与租户的 users 完全不共表。
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS platform_users (
  id CHAR(26) NOT NULL PRIMARY KEY,
  phone VARCHAR(20) NOT NULL,
  name VARCHAR(32) NOT NULL,
  role ENUM('owner','ops','support') NOT NULL DEFAULT 'ops',
  status ENUM('active','disabled') NOT NULL DEFAULT 'active',
  last_login_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uk_platform_phone (phone)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ------------------------------------------------------------
-- 租户的版本与额度。limits 为 NULL 表示"按版本预设"，非 NULL 就是这一户的单独覆盖。
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tenant_plans (
  tenant_id CHAR(26) NOT NULL PRIMARY KEY,
  plan VARCHAR(16) NOT NULL DEFAULT 'free',
  limits JSON NULL,
  trial_ends_at DATE NULL,
  note VARCHAR(255) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ------------------------------------------------------------
-- 用量计数的"展示缓存"。判断永远现数（quota.ts 的 usedOf），这张表只用来画趋势、
-- 免得后台列表每行都 COUNT 一遍全库。
-- period 目前用 '-'（总量）；将来按自然月统计就换成 '2026-12'。
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS usage_counters (
  id CHAR(26) NOT NULL PRIMARY KEY,
  tenant_id CHAR(26) NOT NULL,
  metric VARCHAR(24) NOT NULL,
  period VARCHAR(10) NOT NULL DEFAULT '-',
  value INT NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uk_usage (tenant_id, metric, period)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ------------------------------------------------------------
-- 平台侧操作日志：改版本、改额度这类动作必须留痕，否则"谁给这家开了专业版"查不清。
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS platform_audit (
  id CHAR(26) NOT NULL PRIMARY KEY,
  actor_id CHAR(26) NOT NULL,
  actor_name VARCHAR(32) NOT NULL,
  action VARCHAR(48) NOT NULL,
  target VARCHAR(64) NOT NULL,
  detail JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_platform_audit_time (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ------------------------------------------------------------
-- 给已有的每个租户补一行版本记录：默认专业版（他一直在用全部功能，不能因为上新版本把人阉了）
-- ON DUPLICATE KEY 什么也不改，保证重跑不会把手工调过的额度重置。
-- ------------------------------------------------------------
INSERT INTO tenant_plans (tenant_id, plan, note)
SELECT t.id, 'pro', '升级 016 时按专业版补齐（历史租户默认满权限）'
  FROM tenants t
    ON DUPLICATE KEY UPDATE tenant_id = tenant_plans.tenant_id;
