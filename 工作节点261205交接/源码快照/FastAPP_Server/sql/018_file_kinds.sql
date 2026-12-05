-- 018: 订单文件只留三类
-- 业务口径（2026-12-02 用户定）：原图不上云，服务器上只放
--   待选（preview）→ 客户选图用，带水印预览
--   试修（retouch/final）→ 给客户看的成片，也是交付物
-- 选图结果本身不是文件，落在 order_selections 里。
-- 这里只把 kind 枚举扩出一个 preview（并集方式，不删老值，避免存量行被截断）。

ALTER TABLE order_files
  MODIFY COLUMN kind ENUM('raw', 'retouch', 'final', 'preview', 'plan', 'other') NOT NULL DEFAULT 'other';
