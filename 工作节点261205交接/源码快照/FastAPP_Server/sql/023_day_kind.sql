-- 023: 拍摄日型（正片日 / 场照日 / 未指定）
-- 一天要么只能约正片类套系（zhengpian），要么只能约场照类（changzhao），
-- 要么未指定（kind = NULL，保持旧行为：两种都能约）。
-- 幂等：以 schedule_days.kind 列是否存在为准；先加列，再写测试数据。
-- 注意：本文件不碰 schedule_windows（手排时段），也不改旧字段 mode。

SET @has_kind := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'schedule_days' AND COLUMN_NAME = 'kind'
);
SET @ddl := IF(
  @has_kind = 0,
  'ALTER TABLE schedule_days
     ADD COLUMN kind ENUM(''zhengpian'',''changzhao'') NULL DEFAULT NULL
     COMMENT ''当天可约的套系类型：正片日 / 场照日；NULL = 未指定（两种都能约）''
     AFTER mode',
  'DO 0'
);
PREPARE ddl_stmt FROM @ddl;
EXECUTE ddl_stmt;
DEALLOCATE PREPARE ddl_stmt;

-- 测试数据：2026-12-30、2026-12-31 两天，摄影师 qinglin（青麟），场照日，开放可约。
-- 用 UPSERT 保证幂等：已有当天的行只补 kind / status / note，不覆盖其它字段，
-- 更不会动 schedule_windows 里的手排时段。
INSERT INTO schedule_days (id, date, photographer, mode, kind, status, location, note)
VALUES
  (LEFT(REPLACE(UUID(), '-', ''), 26), '2026-12-30', 'qinglin', NULL, 'changzhao', 'open', NULL, '场照日（023 测试数据）'),
  (LEFT(REPLACE(UUID(), '-', ''), 26), '2026-12-31', 'qinglin', NULL, 'changzhao', 'open', NULL, '场照日（023 测试数据）')
ON DUPLICATE KEY UPDATE
  kind   = VALUES(kind),
  status = VALUES(status),
  note   = VALUES(note);
