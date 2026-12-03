-- 019: 排期模板（表）。
--
-- 注意：这里**只建表**。`users` 的四个新字段（permissions / disabled / title / last_login_at）
-- 由 scripts/migrate.ts 的 ensureColumns() 在跑 SQL 之前补 —— 原因是 MySQL 8 没有
-- "ADD COLUMN IF NOT EXISTS"，而 PREPARE 又不支持 DO 语句，写在 SQL 里必然失败一次。
CREATE TABLE IF NOT EXISTS schedule_templates (
  id CHAR(26) PRIMARY KEY,
  name VARCHAR(32) NOT NULL,
  photographer VARCHAR(24) NULL,
  windows JSON NOT NULL,
  sort INT NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
