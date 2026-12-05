-- 024: LrC 插件桥 —— order_files 记"上传时的原始文件名"
--
-- 摄影师在 Lightroom Classic 里修图时**不改文件名**（使用说明里写死这条红线），
-- 所以客户在小程序里选中的 file_name 可以跟 LrC 目录里的文件名直接对上。
-- 问题在于 order_files.name 是业务展示名（后台可能改成"精修01"），
-- 不能拿来跟磁盘文件名匹配，于是单开一列 fs_name 保存上传时的原始文件名。
--
-- 幂等：以 information_schema 里 fs_name 是否存在为准，已加过就 DO 0。
-- 只 ADD COLUMN，不动存量数据（存量行 fs_name 为 NULL，接口层回退到 url basename）。

SET @has_fs_name := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_files' AND COLUMN_NAME = 'fs_name'
);
SET @ddl := IF(
  @has_fs_name = 0,
  'ALTER TABLE order_files
     ADD COLUMN fs_name VARCHAR(255) NULL
       COMMENT ''上传时的原始文件名（用于和 LrC 本地文件名匹配）''
       AFTER `name`',
  'DO 0'
);
PREPARE ddl_stmt FROM @ddl;
EXECUTE ddl_stmt;
DEALLOCATE PREPARE ddl_stmt;
