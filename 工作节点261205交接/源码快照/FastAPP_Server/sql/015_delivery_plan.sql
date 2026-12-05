-- 修图/交付阶段 + 计划与设备确认
--
-- 三件事各一张表，互不干扰：
--   order_files    这一单的文件（原图 / 试修 / 终稿 / 方案 PDF），只存地址不存二进制
--   order_messages 沟通过程（按阶段分条，不是 IM，是"这条修改意见属于哪个阶段"）
--   order_plans    拍摄计划（客户需求 / 商家排产），计划里挑的设备在 plan_equipment

CREATE TABLE IF NOT EXISTS order_files (
  id          CHAR(26)     NOT NULL,
  order_id    CHAR(26)     NOT NULL,
  kind        ENUM('raw','retouch','final','plan','other') NOT NULL DEFAULT 'other',
  name        VARCHAR(160) NOT NULL,
  url         VARCHAR(800) NOT NULL,
  size        BIGINT       NOT NULL DEFAULT 0,
  note        VARCHAR(200) NULL,
  created_by  CHAR(26)     NULL,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_order_files_order (order_id, kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单文件（原图/试修/终稿/方案）';

CREATE TABLE IF NOT EXISTS order_messages (
  id          CHAR(26)     NOT NULL,
  order_id    CHAR(26)     NOT NULL,
  stage       ENUM('brief','prepare','shoot','retouch','deliver','after') NOT NULL DEFAULT 'retouch',
  sender      ENUM('customer','studio') NOT NULL,
  body        VARCHAR(2000) NOT NULL,
  created_by  CHAR(26)     NULL,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_order_messages_order (order_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单阶段留言（沟通过程）';

CREATE TABLE IF NOT EXISTS order_plans (
  id          CHAR(26)     NOT NULL,
  order_id    CHAR(26)     NOT NULL,
  kind        ENUM('client_brief','studio_plan') NOT NULL,
  status      ENUM('draft','sent','approved','rejected') NOT NULL DEFAULT 'draft',
  note        VARCHAR(1000) NULL,
  pdf_url     VARCHAR(800) NULL,
  sent_at     DATETIME(3)  NULL,
  approved_at DATETIME(3)  NULL,
  created_by  CHAR(26)     NULL,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_order_plans (order_id, kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='拍摄计划';

CREATE TABLE IF NOT EXISTS plan_equipment (
  id           CHAR(26)     NOT NULL,
  plan_id      CHAR(26)     NOT NULL,
  equipment_id CHAR(26)     NULL COMMENT 'NULL = 摄影自定义的一件（没进台账）',
  custom_label VARCHAR(64)  NULL COMMENT '自定义设备名，比如"备用电池 x2"',
  role         ENUM('must','optional','spare') NOT NULL DEFAULT 'must',
  check_state  ENUM('none','packed','on_site','missing') NOT NULL DEFAULT 'none',
  check_note   VARCHAR(200) NULL,
  checked_at   DATETIME(3)  NULL,
  checked_by   CHAR(26)     NULL,
  sort         INT          NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_plan_equipment_plan (plan_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='计划里的设备（含自定义件）';

ALTER TABLE orders
  ADD COLUMN delivered_at DATETIME(3) NULL AFTER updated_at,
  ADD COLUMN finalized_at DATETIME(3) NULL AFTER delivered_at,
  ADD COLUMN export_key VARCHAR(800) NULL AFTER finalized_at;
