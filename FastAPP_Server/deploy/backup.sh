#!/bin/sh
# 每天备份：数据库 dump + 图片目录（图片同时在 ZFS 快照里，这里是第二份）
# 装到 NAS 的 cron：
#   0 3 * * * /vol1/apps/fastapp/deploy/backup.sh >> /vol1/apps/fastapp/data/backup.log 2>&1
set -e

APP_DIR="${APP_DIR:-/vol1/apps/fastapp}"
KEEP_DAYS="${KEEP_DAYS:-14}"
STAMP=$(date +%Y%m%d-%H%M)
OUT="$APP_DIR/data/backups"
mkdir -p "$OUT"

cd "$APP_DIR"

# 1. 数据库（用 mysqldump 保证一致性；直接复制 mysql 数据文件在运行时会坏）
docker compose exec -T db sh -c 'exec mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --quick "$MYSQL_DATABASE"' \
  | gzip > "$OUT/db-$STAMP.sql.gz"

# 2. 图片（打包比逐个同步快，且能看清某一天的量）
tar -czf "$OUT/uploads-$STAMP.tar.gz" -C "$APP_DIR/data" uploads

# 3. 清理旧备份
find "$OUT" -name 'db-*.sql.gz' -mtime +"$KEEP_DAYS" -delete
find "$OUT" -name 'uploads-*.tar.gz' -mtime +"$KEEP_DAYS" -delete

echo "[backup] $(date '+%F %T') ok -> $OUT"
