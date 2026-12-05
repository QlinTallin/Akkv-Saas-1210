-- 设备状态：使用中 / 维修中 / 已出售。
--
-- 为什么单独一列而不是复用 retired_at：
--   "维修中"不是退役，机器还会回来；"已出售"要保留历史收益，不能删记录。
--   一个 ENUM 说清当前状态，retired_at 记的是时间点，两者不冲突。
--
-- 对统计的影响：已出售不计入"在役资产"，但收益仍然算进历史（否则回本率会变假）。

ALTER TABLE equipment
  ADD COLUMN status ENUM('in_use','repairing','sold') NOT NULL DEFAULT 'in_use' AFTER category,
  ADD COLUMN status_note VARCHAR(64) NULL COMMENT '如"送修 Sony 换快门"、"2026-03 出给同行"';

UPDATE equipment SET status = 'in_use' WHERE status IS NULL;
