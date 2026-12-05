-- 010_schedule_windows.sql
-- 商家自己排「当天哪几个时段可以约」。
--
-- 之前的模型是：营业时间(10:00-19:00) + 每个套系的时长 → 自动切成若干时段。
-- 实际用起来不够：摄影师常有"上午一场、下午两场、晚上不接"的安排，或者漫展当天只开 3 个整点。
-- 这张表就是"某天某摄影师的可约时段"，有记录就以它为准，没记录才回落到自动切分。
--
-- 注意：capacity 是"这个时段能接几单"（多数时候 1；漫展现场跟拍可以设 2-3）。

CREATE TABLE IF NOT EXISTS `schedule_windows` (
  `id`            VARCHAR(40)  NOT NULL,
  `tenant_id`     VARCHAR(32)  NOT NULL DEFAULT 't-default',
  `date`          DATE         NOT NULL,
  `photographer`  ENUM('qinglin','xiaqi') NOT NULL,
  `start_time`    CHAR(5)      NOT NULL,
  `end_time`      CHAR(5)      NOT NULL,
  `capacity`      INT          NOT NULL DEFAULT 1,
  `created_at`    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_window` (`date`, `photographer`, `start_time`),
  KEY `idx_window_lookup` (`tenant_id`, `date`, `photographer`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
