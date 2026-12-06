-- 025: 参考资料通道（bug5）
-- 客户与商家互传参考图复用 order_files，kind 并集式扩一个 'reference'。
-- 只加值不删值：存量 raw / retouch / final / preview / plan / other 一个不动，
-- 老行不会被截断成空值。文字想法复用 order_messages 的 stage='brief'，无需改表。

ALTER TABLE order_files
  MODIFY COLUMN kind ENUM('raw', 'retouch', 'final', 'preview', 'plan', 'other', 'reference') NOT NULL DEFAULT 'other';
