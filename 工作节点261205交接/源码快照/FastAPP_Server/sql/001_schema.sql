-- ============================================================
-- 两小只摄影 —— MySQL 8.0 结构（22 张表）
-- 设计原则：
--   1. 金额一律 INT，单位「分」
--   2. 日期 DATE / 时间 VARCHAR(5) 的 'HH:mm'，不让时区参与运算
--   3. 订单只有一个状态字段（老系统 6 个布尔 + 触发器同步的教训）
--   4. 所有运营可改的值放表里，不放代码常量
-- 执行：mysql -u root -p fastapp < sql/001_schema.sql
-- ============================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';

-- ------------------------------------------------------------
-- 1. 用户
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id            CHAR(26)     NOT NULL,
  openid        VARCHAR(64)  NULL COMMENT '微信 openid',
  unionid       VARCHAR(64)  NULL,
  nickname      VARCHAR(64)  NOT NULL DEFAULT '',
  avatar_url    VARCHAR(512) NULL,
  phone         VARCHAR(20)  NULL,
  role          ENUM('admin','photographer','customer') NOT NULL DEFAULT 'customer',
  photographer  VARCHAR(32)  NULL COMMENT 'role=photographer 时对应 photographers.value',
  is_guest      TINYINT(1)   NOT NULL DEFAULT 0,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_users_openid (openid),
  KEY idx_users_phone (phone)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户';

-- ------------------------------------------------------------
-- 2. 摄影师（运营可加人，不用发版）
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS photographers (
  value       VARCHAR(32)  NOT NULL,
  label       VARCHAR(32)  NOT NULL,
  intro       VARCHAR(255) NULL,
  avatar_url  VARCHAR(512) NULL,
  active      TINYINT(1)   NOT NULL DEFAULT 1,
  sort        INT          NOT NULL DEFAULT 0,
  PRIMARY KEY (value)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='摄影师名单';

-- ------------------------------------------------------------
-- 3. 套餐
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS packages (
  id            VARCHAR(40)  NOT NULL,
  name          VARCHAR(64)  NOT NULL,
  description   VARCHAR(255) NOT NULL DEFAULT '',
  price         INT          NOT NULL COMMENT '单价（分），团片为每人价',
  price_xiaqi   INT          NULL COMMENT '夏七的差异价（分），NULL=同价',
  duration      VARCHAR(32)  NOT NULL DEFAULT '',
  tags          JSON         NULL,
  service_type  ENUM('zhengpian','changzhao') NOT NULL,
  per_person    TINYINT(1)   NOT NULL DEFAULT 0,
  min_guests    INT          NOT NULL DEFAULT 1,
  active        TINYINT(1)   NOT NULL DEFAULT 1,
  sort          INT          NOT NULL DEFAULT 0,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='拍摄套餐';

-- ------------------------------------------------------------
-- 4. 客片（按品牌分类）
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS photos (
  id          VARCHAR(40)  NOT NULL,
  url         VARCHAR(512) NOT NULL,
  title       VARCHAR(64)  NOT NULL DEFAULT '',
  category    VARCHAR(32)  NOT NULL DEFAULT '',
  brand_id    VARCHAR(40)  NULL COMMENT '= partners.id',
  featured    TINYINT(1)   NOT NULL DEFAULT 0,
  hero        TINYINT(1)   NOT NULL DEFAULT 0,
  ratio       DECIMAL(4,3) NULL COMMENT '宽/高，瀑布流占位用',
  sort        INT          NOT NULL DEFAULT 0,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_photos_brand (brand_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='客片';

-- ------------------------------------------------------------
-- 5. 漫展计划
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS comic_cons (
  id           VARCHAR(40)  NOT NULL,
  name         VARCHAR(64)  NOT NULL,
  cover_url    VARCHAR(512) NOT NULL DEFAULT '',
  start_date   DATE         NOT NULL,
  end_date     DATE         NOT NULL,
  location     VARCHAR(128) NOT NULL DEFAULT '',
  description  VARCHAR(512) NULL,
  sort         INT          NOT NULL DEFAULT 0,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='漫展计划';

-- ------------------------------------------------------------
-- 6. 设备
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS equipment (
  id        VARCHAR(40) NOT NULL,
  name      VARCHAR(64) NOT NULL,
  category  ENUM('body','lens','light','gear') NOT NULL,
  brand     VARCHAR(32) NOT NULL DEFAULT '',
  icon      VARCHAR(64) NULL,
  sort      INT         NOT NULL DEFAULT 0,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='设备清单';

-- ------------------------------------------------------------
-- 7. 合作品牌（首页"本站品牌" = 客片分类）
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS partners (
  id        VARCHAR(40)  NOT NULL,
  name      VARCHAR(64)  NOT NULL,
  category  VARCHAR(64)  NOT NULL DEFAULT '',
  logo_url  VARCHAR(512) NULL,
  icon      VARCHAR(64)  NULL,
  sort      INT          NOT NULL DEFAULT 0,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='合作品牌';

-- ------------------------------------------------------------
-- 8. 公告
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notices (
  id            VARCHAR(40)  NOT NULL,
  title         VARCHAR(128) NOT NULL,
  content       TEXT         NOT NULL,
  published_at  DATE         NOT NULL,
  pinned        TINYINT(1)   NOT NULL DEFAULT 0,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='公告';

-- ------------------------------------------------------------
-- 9. 文案（key-value，后台可改）
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS texts (
  k  VARCHAR(64) NOT NULL,
  v  TEXT        NOT NULL,
  PRIMARY KEY (k)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='站点文案';

-- ------------------------------------------------------------
-- 10. 配置（JSON，后台可改：定金比例、时段模板、政策长文）
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS settings (
  k  VARCHAR(64) NOT NULL,
  v  JSON        NOT NULL,
  PRIMARY KEY (k)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='运营配置';

-- ------------------------------------------------------------
-- 11. 排期日（一天一位摄影师一行）
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schedule_days (
  id            CHAR(26) NOT NULL,
  date          DATE     NOT NULL,
  photographer  VARCHAR(32) NOT NULL,
  mode          ENUM('zhengpian','changzhao') NULL,
  status        ENUM('open','full','rest') NOT NULL DEFAULT 'open',
  location      VARCHAR(128) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_day (date, photographer)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='排期日';

-- ------------------------------------------------------------
-- 12. 排期时段
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schedule_slots (
  id            CHAR(26)    NOT NULL,
  date          DATE        NOT NULL,
  photographer  VARCHAR(32) NOT NULL,
  start_time    VARCHAR(5)  NOT NULL COMMENT 'HH:mm',
  end_time      VARCHAR(5)  NOT NULL,
  capacity      INT         NOT NULL DEFAULT 1,
  booked        INT         NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uk_slot (date, photographer, start_time),
  KEY idx_slot_date (date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='排期时段';

-- ------------------------------------------------------------
-- 13. 订单（单一状态字段，7 态）
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orders (
  id               CHAR(26)     NOT NULL,
  order_no         VARCHAR(32)  NOT NULL,
  user_id          CHAR(26)     NOT NULL,
  photographer     VARCHAR(32)  NOT NULL,
  status           ENUM('pending_deposit','waiting_shoot','waiting_retouch','retouch_review','pending_balance','delivered','cancelled') NOT NULL DEFAULT 'pending_deposit',
  service_type     ENUM('zhengpian','changzhao') NOT NULL,
  package_id       VARCHAR(40)  NOT NULL,
  package_name     VARCHAR(64)  NOT NULL,
  package_price    INT          NOT NULL COMMENT '下单时的单价快照（分）',
  guest_count      INT          NOT NULL DEFAULT 1,
  total_amount     INT          NOT NULL COMMENT '应收（分，已扣优惠）',
  deposit_amount   INT          NOT NULL,
  balance_amount   INT          NOT NULL,
  discount_amount  INT          NOT NULL DEFAULT 0,
  paid_amount      INT          NOT NULL DEFAULT 0,
  scheduled_date   DATE         NOT NULL,
  slot_start       VARCHAR(5)   NOT NULL,
  slot_end         VARCHAR(5)   NOT NULL,
  location_type    ENUM('outdoor','comic_con') NOT NULL DEFAULT 'outdoor',
  location_detail  VARCHAR(255) NOT NULL DEFAULT '',
  contact_name     VARCHAR(64)  NOT NULL,
  contact_phone    VARCHAR(20)  NOT NULL,
  contact_wechat   VARCHAR(64)  NULL,
  coupon_id        VARCHAR(40)  NULL,
  download_url     VARCHAR(512) NULL,
  site_map_url     VARCHAR(512) NULL,
  retouch_images   JSON         NULL,
  note             VARCHAR(512) NULL,
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_orders_no (order_no),
  KEY idx_orders_user (user_id),
  KEY idx_orders_date (scheduled_date),
  KEY idx_orders_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单';

-- ------------------------------------------------------------
-- 14. 订单操作日志（谁改了什么，可追溯）
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS order_logs (
  id         CHAR(26)  NOT NULL,
  order_id   CHAR(26)  NOT NULL,
  action     VARCHAR(32) NOT NULL,
  actor_id   CHAR(26)  NULL,
  payload    JSON      NULL,
  created_at DATETIME  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_logs_order (order_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单操作日志';

-- ------------------------------------------------------------
-- 15. 优惠券模板
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS coupons (
  id          VARCHAR(40) NOT NULL,
  name        VARCHAR(64) NOT NULL,
  type        ENUM('amount','percent') NOT NULL,
  value       INT         NOT NULL COMMENT 'amount=立减(分)；percent=折扣百分比，88 表示 88 折',
  min_amount  INT         NOT NULL DEFAULT 0 COMMENT '门槛（分）',
  valid_from  DATE        NOT NULL,
  valid_to    DATE        NOT NULL,
  target_type ENUM('zhengpian','changzhao','all') NOT NULL DEFAULT 'all',
  stock       INT         NOT NULL DEFAULT 0 COMMENT '0=不限量',
  claimed     INT         NOT NULL DEFAULT 0,
  active      TINYINT(1)  NOT NULL DEFAULT 1,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='优惠券模板';

-- ------------------------------------------------------------
-- 16. CDK 券码
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS coupon_codes (
  code      VARCHAR(32) NOT NULL,
  coupon_id VARCHAR(40) NOT NULL,
  status    ENUM('unused','used') NOT NULL DEFAULT 'unused',
  used_at   DATETIME    NULL,
  used_by   CHAR(26)    NULL,
  order_id  CHAR(26)    NULL,
  PRIMARY KEY (code),
  KEY idx_code_coupon (coupon_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='CDK 券码';

-- ------------------------------------------------------------
-- 17. 用户领的券
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_coupons (
  id         CHAR(26) NOT NULL,
  user_id    CHAR(26) NOT NULL,
  coupon_id  VARCHAR(40) NOT NULL,
  code       VARCHAR(32) NULL COMMENT '由 CDK 兑换得到时记录',
  status     ENUM('unused','used') NOT NULL DEFAULT 'unused',
  claimed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  used_at    DATETIME NULL,
  order_id   CHAR(26)  NULL,
  PRIMARY KEY (id),
  KEY idx_uc_user (user_id, status),
  UNIQUE KEY uk_uc_user_coupon (user_id, coupon_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户优惠券';

-- ------------------------------------------------------------
-- 18. 支付流水
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payments (
  id             CHAR(26) NOT NULL,
  order_id       CHAR(26) NOT NULL,
  stage          ENUM('deposit','balance') NOT NULL,
  amount         INT      NOT NULL,
  provider       ENUM('wechat','offline') NOT NULL DEFAULT 'wechat',
  status         ENUM('created','paid','failed') NOT NULL DEFAULT 'created',
  prepay_id      VARCHAR(128) NULL,
  transaction_id VARCHAR(64)  NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at        DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_pay_order_stage (order_id, stage),
  KEY idx_pay_txn (transaction_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='支付流水';

-- ------------------------------------------------------------
-- 19. 意见反馈
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS feedback (
  id         CHAR(26) NOT NULL,
  user_id    CHAR(26) NULL,
  type       VARCHAR(32) NOT NULL DEFAULT 'other',
  content    TEXT NOT NULL,
  contact    VARCHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='反馈';

-- ------------------------------------------------------------
-- 20. 手机验证码（不引入 Redis 时用它，带过期与尝试次数）
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS phone_codes (
  phone      VARCHAR(20) NOT NULL,
  code       VARCHAR(6)  NOT NULL,
  expires_at DATETIME    NOT NULL,
  attempts   INT         NOT NULL DEFAULT 0,
  created_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (phone)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='手机验证码';

-- ------------------------------------------------------------
-- 21. 上传文件
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS uploads (
  id         CHAR(26)   NOT NULL,
  user_id    CHAR(26)   NULL,
  path       VARCHAR(512) NOT NULL,
  url        VARCHAR(512) NOT NULL,
  size       INT        NOT NULL DEFAULT 0,
  created_at DATETIME   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='上传记录';

-- ------------------------------------------------------------
-- 22. 迁移记录（simple-migrator，脚本按文件名顺序执行）
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schema_migrations (
  version    VARCHAR(128) NOT NULL,
  applied_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='迁移记录';
