-- 个人偏好：视图模式、核算口径、看板布局。
--
-- 为什么按用户而不是按租户：
--   三个人三种习惯是常态（店长看表、摄影师看日程），
--   按租户存必然变成"最后一个改的人决定所有人"。
-- payload 用 JSON 而不是一列一个字段：
--   偏好会长（视图、口径、卡片布局、快捷动作），一列一个字段要改 8 次表。

CREATE TABLE IF NOT EXISTS user_prefs (
  user_id    CHAR(26) NOT NULL,
  payload    JSON     NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='个人偏好（视图/口径/布局）';
