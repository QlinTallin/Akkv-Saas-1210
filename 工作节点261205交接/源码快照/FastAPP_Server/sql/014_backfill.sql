-- 订单补录：把纸质/微信里的历史订单落到系统里
--
-- 三种身份落法：
--   1) 客户已经有账号（手机号登录过）→ 直接挂到那个 user_id
--   2) 客户还没登录过 → 建一个 is_placeholder=1 的占位账号，手机号先存着
--      等他哪天用手机号登录，登录流程会把占位账号转正并归集这些订单
--   3) 连手机号都没有（到店客户）→ 占位账号，昵称就叫"到店客户"
--
-- username 是给"账号登录"用的（客户自定义），手机号才是天然主键。

ALTER TABLE users
  ADD COLUMN username VARCHAR(32) NULL AFTER phone,
  ADD COLUMN is_placeholder TINYINT(1) NOT NULL DEFAULT 0 AFTER is_guest,
  ADD COLUMN placeholder_note VARCHAR(128) NULL AFTER is_placeholder,
  ADD UNIQUE KEY uk_users_username (username);

ALTER TABLE orders
  ADD COLUMN is_backfill TINYINT(1) NOT NULL DEFAULT 0 AFTER note,
  ADD COLUMN backfill_by CHAR(26) NULL AFTER is_backfill,
  ADD KEY idx_orders_backfill (is_backfill);
