-- 006: 排期日备注（请假原因 / 漫展说明）
--
-- 背景：schedule_days 原来只有 status(open/full/rest) + mode + location，
-- 后台标记"这天休息"时没法写原因，摄影师事后看不懂自己为什么关了这天。

ALTER TABLE schedule_days
  ADD COLUMN note VARCHAR(128) NULL COMMENT '备注：请假/不可约原因/漫展说明' AFTER location;
