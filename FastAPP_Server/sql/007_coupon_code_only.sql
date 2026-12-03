-- 007: 优惠券分两类
--   公开券  code_only = 0 —— 客户在"优惠券"页自己领
--   券码券  code_only = 1 —— 不在列表里出现，只能输 code 兑换（线下发卡、漫展宣传、老客户定向）
-- 券码券仍然走 coupons 表，只是靠 code_only 区分，避免两套券表长出一堆 if。

ALTER TABLE coupons
  ADD COLUMN code_only TINYINT NOT NULL DEFAULT 0 AFTER target_type,
  ADD COLUMN code VARCHAR(32) NULL AFTER code_only;

-- 券码全局唯一：同一个码不能对应两张券
ALTER TABLE coupons ADD UNIQUE KEY uk_coupons_code (code);
