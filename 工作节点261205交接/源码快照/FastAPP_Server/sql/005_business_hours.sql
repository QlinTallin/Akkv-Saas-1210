-- ============================================================
-- 005 营业参数（取代原来的三个固定时段模板）
-- ============================================================
-- 004 之后，时段不再从 settings.slots 读模板，而是按每个商品的 duration_min
-- 从「几点开门、几点关门」往后推算（见 src/lib/slots.ts）。
-- 所以需要一条 businessHours 配置，让运营/租户自己改营业时间。
--
-- 旧的 settings.slots 保留不动（不删数据），只是代码不再读它。
-- 等后台的营业时间页做完、确认没人依赖它之后再单独删。
--
-- 注意：settings 表只有 (k, v) 两列，没有 updated_at。
-- 第一版这里多写了 updated_at，MySQL 直接报
--   Unknown column 'updated_at' in 'field list'
-- 导致 api 容器反复重启（entrypoint 迁移失败）。
-- ============================================================

INSERT IGNORE INTO settings (k, v) VALUES (
  'businessHours',
  JSON_OBJECT(
    'opensAt', '10:00',
    'closesAt', '19:00',
    'defaultDurationMin', 120,
    'defaultBufferMin', 30,
    'minSellableMin', 30,
    'closedWeekdays', JSON_ARRAY(1)
  )
);
