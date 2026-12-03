-- 017: 交付流程改造（拷贝完成 / 客户选图 / 试修确认）
-- 顺序很重要：先把枚举扩成"老值 + 新值"的并集，搬完数据再收口。
-- 反过来的话，UPDATE 写 'copying' 会因为枚举里还没有它而报
-- "Data truncated for column 'status'" —— 第一次部署就是这么挂的。

-- 1) 枚举扩成并集（保留老的 waiting_retouch，否则存量行会被截断）
ALTER TABLE orders
  MODIFY COLUMN status ENUM(
    'pending_deposit',
    'waiting_shoot',
    'waiting_retouch',
    'copying',
    'copied',
    'selecting',
    'retouch_review',
    'pending_balance',
    'delivered',
    'cancelled'
  ) NOT NULL DEFAULT 'pending_deposit';

-- 2) 老语义搬迁：待修图 = 照片已拍完、还没开始修 → 新流程的「待拷贝」
UPDATE orders SET status = 'copying' WHERE status = 'waiting_retouch';

-- 3) 收口成八态（去掉 waiting_retouch）
ALTER TABLE orders
  MODIFY COLUMN status ENUM(
    'pending_deposit',
    'waiting_shoot',
    'copying',
    'copied',
    'selecting',
    'retouch_review',
    'pending_balance',
    'delivered',
    'cancelled'
  ) NOT NULL DEFAULT 'pending_deposit';

-- 4) 拷贝与选图字段（幂等：以 copy_folder 是否存在为准，一次加五列）
SET @has_copy_folder := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME = 'copy_folder'
);
SET @ddl := IF(
  @has_copy_folder = 0,
  'ALTER TABLE orders
     ADD COLUMN copy_folder VARCHAR(255) NULL COMMENT ''摄影电脑上的拷贝目录'',
     ADD COLUMN copied_at DATETIME(3) NULL COMMENT ''标记拷贝完成的时间'',
     ADD COLUMN select_opened_at DATETIME(3) NULL COMMENT ''开放选图的时间'',
     ADD COLUMN select_closed_at DATETIME(3) NULL COMMENT ''关闭选图的时间'',
     ADD COLUMN revision_count INT NOT NULL DEFAULT 0 COMMENT ''客户提出的修改意见次数''',
  'DO 0'
);
PREPARE ddl_stmt FROM @ddl;
EXECUTE ddl_stmt;
DEALLOCATE PREPARE ddl_stmt;

-- 5) 客户在小程序里的选图结果（只记文件名与是否选中，图仍在摄影本地）
CREATE TABLE IF NOT EXISTS order_selections (
  id          CHAR(26)   NOT NULL PRIMARY KEY,
  order_id    CHAR(26)   NOT NULL,
  file_name   VARCHAR(255) NOT NULL,
  picked      TINYINT(1) NOT NULL DEFAULT 0,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uk_selection (order_id, file_name),
  KEY idx_selection_order (order_id),
  CONSTRAINT fk_selection_order FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
