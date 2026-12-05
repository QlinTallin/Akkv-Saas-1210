-- 021: 漫展宣传图（一展多图）。
-- cover_url 继续保留：老数据/老版小程序仍读它；后台新增第一张宣传图时自动回写。
-- 幂等：只用 CREATE TABLE IF NOT EXISTS，不用任何 DO / PREPARE 语句
-- （MySQL 不支持 DO 0，历史上曾让整个迁移中断、容器反复重启）。
CREATE TABLE IF NOT EXISTS comic_media (
  id          CHAR(26)     NOT NULL,
  con_id      VARCHAR(40)  NOT NULL,
  url         VARCHAR(1024) NOT NULL,
  kind        ENUM('poster','banner') NOT NULL DEFAULT 'poster',
  sort        INT          NOT NULL DEFAULT 0,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_comic_media_con (con_id, sort),
  CONSTRAINT fk_comic_media_con FOREIGN KEY (con_id) REFERENCES comic_cons (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='漫展宣传图';
