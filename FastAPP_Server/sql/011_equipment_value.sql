-- 设备价值：财务字段 + 订单关联。全部是加法，不动原有流程。
--
-- 为什么放在 equipment 上而不是另建一张表：
--   购入价、折旧月数、维修累计都是设备本身的属性，一张表说得清；
--   单独一张表会多一次 join，而且字段永远是 1:1。
--
-- role 的必要性：一次拍摄可能是「A7R5 主机 + 24-70 主力 + 85 定焦备机」，
--   备机也要记，但分摊权重不同，所以必须区分 primary / extra / backup。

ALTER TABLE equipment
  ADD COLUMN purchase_price   INT      NULL COMMENT '购入价（分），NULL = 没登记',
  ADD COLUMN purchased_at     DATE     NULL COMMENT '购入日期，用来算折旧月数',
  ADD COLUMN expect_months    SMALLINT NULL DEFAULT 48 COMMENT '预计折旧月数：机身 48、镜头 60、灯 60',
  ADD COLUMN maintenance_cost INT      NOT NULL DEFAULT 0 COMMENT '累计维修保养（分）',
  ADD COLUMN retired_at       DATE     NULL COMMENT '退役/卖出日期，NULL = 在用';

CREATE TABLE IF NOT EXISTS equipment_usage (
  order_id     CHAR(26)    NOT NULL,
  equipment_id VARCHAR(40) NOT NULL,
  role         ENUM('primary','extra','backup') NOT NULL DEFAULT 'primary',
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (order_id, equipment_id),
  KEY idx_usage_equip (equipment_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单用了哪台设备（设备收益的唯一数据源）';

-- 演示数据标记：虚拟订单能一键删除，不会污染真实订单
ALTER TABLE orders
  ADD COLUMN is_demo TINYINT NOT NULL DEFAULT 0 COMMENT '1 = 演示数据，可整批删除';
