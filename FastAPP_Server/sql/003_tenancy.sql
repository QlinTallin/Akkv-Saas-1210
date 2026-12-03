-- 003_tenancy.sql —— 多租户的"提前留位"，不是完整多租户
--
-- 现在的现实：一套系统、一个工作室、三五个人用。
-- 以后的现实：多个工作室（租户）共用一套后端，小程序共用、商家端一家一个账号。
--
-- 这个文件只做两件最便宜的事：
--   1. 建 tenants 表，让"租户"成为数据库里真实存在的东西（而不是代码里的常量）
--   2. 给业务表加 tenant_id（默认 t-default），以后加过滤条件不用重建表、不用停机
--
-- 故意没做的事（等真有第二个租户再补，别提前上复杂度）：
--   - 没有把 tenant_id 加进唯一键/主键（会改变现有索引结构，且现在只有一租户）
--   - 没有做查询隔离（现在的所有 SQL 都还按单租户写，加了过滤反而掩盖问题）
--   - texts / settings 仍是全局键值表；多租户时它们应变成 (tenant_id, k) 复合主键
--
-- 幂等：用 information_schema 判断，重复执行不会报"列已存在"。
--
-- 注意：这个文件里有存储过程，必须用 `npm run db:migrate` 执行（整段发送给服务器）。
--       用 mysql 命令行 source 会按分号切断，报语法错误。

CREATE TABLE IF NOT EXISTS tenants (
  id          VARCHAR(32)  NOT NULL PRIMARY KEY COMMENT '租户 id，同时是对象存储的键前缀',
  name        VARCHAR(64)  NOT NULL COMMENT '工作室名称',
  status      ENUM('active','suspended') NOT NULL DEFAULT 'active',
  plan        VARCHAR(32)  NOT NULL DEFAULT 'basic',
  note        VARCHAR(255) NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='租户（工作室）';

INSERT IGNORE INTO tenants (id, name, note) VALUES ('t-default', '两小只摄影', '默认租户，单租户阶段所有数据都属于它');

DROP PROCEDURE IF EXISTS fastapp_add_tenant_id;

CREATE PROCEDURE fastapp_add_tenant_id()
BEGIN
  DECLARE done INT DEFAULT 0;
  DECLARE tname VARCHAR(64);
  DECLARE cur CURSOR FOR
    SELECT t.TABLE_NAME
      FROM information_schema.TABLES t
     WHERE t.TABLE_SCHEMA = DATABASE()
       AND t.TABLE_NAME IN (
         'users','photographers','packages','photos','comic_cons','equipment','partners','notices',
         'schedule_days','schedule_slots','orders','order_logs','coupons','coupon_codes',
         'user_coupons','payments','feedback','uploads'
       )
       AND NOT EXISTS (
         SELECT 1 FROM information_schema.COLUMNS c
          WHERE c.TABLE_SCHEMA = DATABASE()
            AND c.TABLE_NAME = t.TABLE_NAME
            AND c.COLUMN_NAME = 'tenant_id'
       );
  DECLARE CONTINUE HANDLER FOR NOT FOUND SET done = 1;

  OPEN cur;
  read_loop: LOOP
    FETCH cur INTO tname;
    IF done = 1 THEN LEAVE read_loop; END IF;
    SET @ddl = CONCAT(
      'ALTER TABLE `', tname, '`',
      ' ADD COLUMN tenant_id VARCHAR(32) NOT NULL DEFAULT ''t-default'' COMMENT ''所属租户''',
      ', ADD KEY `idx_', tname, '_tenant` (tenant_id)'
    );
    PREPARE stmt FROM @ddl;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END LOOP;
  CLOSE cur;
END;

CALL fastapp_add_tenant_id();

DROP PROCEDURE fastapp_add_tenant_id;
