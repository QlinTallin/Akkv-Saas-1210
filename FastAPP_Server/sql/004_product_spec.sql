-- ============================================================
-- 004 产品规格字段（产品即人数档，不另建档位表）
-- ============================================================
-- 为什么不再建一张 price_tiers 表：
--   现有 packages 已经把「类型 × 人数」拍平成了商品（单人正片/双人正片/团片正片…），
--   再加一层档位表，会让「商品」和「档位」两处都能定价格，永远对不上。
--   所以人数档只是商品的一个属性，价格就在商品上。
--   3–4 人这种非标单，走订单级改价（orders.package_price 允许被改），不在商品表里表达。
--
-- 这里补的四个字段，都是「排期与交付需要，但现在没地方放」的：
--   duration_min  拍摄本身多久（分钟）——排期按它算，不按固定时段
--   buffer_min    拍完到下一单之间的缓冲（交通/换装/收拾）——D-27
--   retouch_count 精修张数——D-09，按产品配；NULL 表示该租户还没配置
--   selector      谁选片——工作台设置项，按产品可不同
--   headcount_band 单人/双人/团片——只用于展示与筛选，不参与计价
-- ============================================================

ALTER TABLE packages
  ADD COLUMN headcount_band ENUM('single','double','group') NOT NULL DEFAULT 'single'
    COMMENT '人数档：仅用于展示与筛选，不参与计价' AFTER service_type,
  ADD COLUMN duration_min INT NOT NULL DEFAULT 120
    COMMENT '拍摄时长（分钟），排期按它推时段' AFTER duration,
  ADD COLUMN buffer_min INT NOT NULL DEFAULT 30
    COMMENT '拍完后的缓冲（分钟），交通/换装/收拾不计入档期但必须留' AFTER duration_min,
  ADD COLUMN retouch_count INT NULL
    COMMENT '精修张数，NULL=该租户尚未配置' AFTER buffer_min,
  ADD COLUMN selector ENUM('workshop','customer') NOT NULL DEFAULT 'workshop'
    COMMENT '谁选片：工作室选 / 客户选' AFTER retouch_count;

-- ------------------------------------------------------------
-- 回填两小只摄影的现有五个商品
-- 正片 9 张精修来自 SOP 02 §9「正片默认精修 9 张」；
-- 场照的精修张数 SOP 没有规定，故意留 NULL，由租户在开通向导第 2 步自己填。
-- ------------------------------------------------------------
UPDATE packages SET headcount_band='single', duration_min=120, buffer_min=30, retouch_count=9,  selector='workshop' WHERE id='pkg-zp-single';
UPDATE packages SET headcount_band='double', duration_min=120, buffer_min=30, retouch_count=9,  selector='workshop' WHERE id='pkg-zp-double';
UPDATE packages SET headcount_band='group',  duration_min=150, buffer_min=30, retouch_count=9,  selector='workshop' WHERE id='pkg-zp-group';
UPDATE packages SET headcount_band='single', duration_min=30,  buffer_min=15, retouch_count=NULL, selector='workshop' WHERE id='pkg-cz-single';
UPDATE packages SET headcount_band='group',  duration_min=40,  buffer_min=15, retouch_count=NULL, selector='workshop' WHERE id='pkg-cz-group';

-- ------------------------------------------------------------
-- 订单表：把「拍摄时长」快照下来
-- 理由：商品时长以后会被改（D-26 允许租户随时改），
-- 但历史订单的排期与工时不能被后来的改价/改时长影响。
-- ------------------------------------------------------------
ALTER TABLE orders
  ADD COLUMN duration_min INT NOT NULL DEFAULT 0
    COMMENT '下单时的拍摄时长快照（分钟），0=未记录' AFTER slot_end,
  ADD COLUMN buffer_min INT NOT NULL DEFAULT 0
    COMMENT '下单时的缓冲快照（分钟）' AFTER duration_min;
