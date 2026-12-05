-- 009 内容草稿与发布版本
--
-- 为什么要有这两张表：
--   现在后台改一个字段就立刻写库、立刻对外生效，于是有三件事都做不到：
--     1. 一次改十个字段没有事务 —— 改到一半失败，客户会看到"价格改了、时长没改"；
--     2. 改错了救不回来 —— 没有历史版本；
--     3. 预览只能看线上的 —— 改完才知道长什么样。
--
--   所以把"编辑"和"对外生效"拆开：
--     content_drafts   只有一行（id=1）。草稿整份存这里，客户看不到。
--     content_versions 每次发布追加一行，payload 是发布那一刻的完整快照，可回滚。
--
--   草稿只有一份，是因为这个后台只有店长/运营一个人会改（多人协作要"按人草稿+合并"，
--   那是另一个量级的事，等真有两个人在同时改再加）。

CREATE TABLE IF NOT EXISTS `content_drafts` (
  `id` TINYINT NOT NULL DEFAULT 1,
  `payload` LONGTEXT NOT NULL,
  `updated_by` VARCHAR(26) NULL,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `content_versions` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `version` INT NOT NULL,
  `payload` LONGTEXT NOT NULL,
  `note` VARCHAR(200) NULL,
  `created_by` VARCHAR(26) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_content_versions_version` (`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
