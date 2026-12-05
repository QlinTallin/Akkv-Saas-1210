-- 020: 摄影师的默认权限补齐（例图、价格、文案这类内容编辑给到每个人）。
-- 只在"还是老的四项默认值"时重置，已经手调过的账号不动。
UPDATE users
   SET permissions = NULL
 WHERE role = 'photographer'
   AND (permissions IS NULL
        OR JSON_LENGTH(permissions) <= 4);
