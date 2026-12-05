#!/usr/bin/env bash
# 数据库体检：016 迁移报 "Got error 168 - Unknown (generic) error from engine" 时用它定位。
# 只读，不改任何数据。
#
# 用法（两条都行）：
#   cd /vol1/apps/fastapp && sudo bash deploy/db-probe.sh
#   sudo bash /vol1/apps/FastAPP_Server/deploy/db-probe.sh /vol1/apps/fastapp
#
# 注意：它必须能读到 docker-compose.yml 同级的 .env（密码在里面），
# 所以会先 cd 到"应用目录"，而不是脚本自己所在的目录。

set -uo pipefail

APP="${1:-${APP_DIR:-/vol1/apps/fastapp}}"
if [[ ! -f "$APP/docker-compose.yml" ]]; then
  echo "✗ $APP 下没有 docker-compose.yml。请把应用目录作为第一个参数传进来："
  echo "   sudo bash $0 /vol1/apps/fastapp"
  exit 1
fi
cd "$APP" || exit 1

# shellcheck disable=SC1091
set -a; . ./.env; set +a
ROOT_PASS="${MYSQL_ROOT_PASSWORD:-}"
DB_NAME="${DB_NAME:-fastapp}"
DATA_DIR="$APP/data/mysql/$DB_NAME"

q() { sudo docker compose exec -T db mysql -uroot -p"$ROOT_PASS" -N -B "$DB_NAME" -e "$1" 2>&1; }

echo "应用目录：$APP"
echo "数据目录：$DATA_DIR"

echo
echo "== 1. 磁盘"
if [[ -d "$APP/data" ]]; then
  sudo df -h "$APP/data" | tail -2
else
  echo "  ./data 不存在（说明用的是命名卷，跳过）"
fi

echo
echo "== 2. 能不能新建表（关键：这条也失败 = 磁盘/文件系统问题，不是 SQL）"
PROBE="_probe_$RANDOM"
OUT=$(q "CREATE TABLE $PROBE (id INT) ENGINE=InnoDB;")
if [[ "$OUT" == *168* ]]; then
  echo "  ✗ 连一张空表都建不了 → 存储层问题"
  echo "    报错：$OUT"
elif [[ "$OUT" == *ERROR* ]]; then
  echo "  ? 输出：$OUT"
else
  q "DROP TABLE IF EXISTS $PROBE" >/dev/null
  echo "  ✓ 可以正常建表（那问题只在特定表，多半是孤儿 .ibd）"
fi

echo
echo "== 3. 四张表在字典里吗"
q "SELECT table_name FROM information_schema.tables
    WHERE table_schema='$DB_NAME'
      AND table_name IN ('platform_users','tenant_plans','usage_counters','platform_audit');" \
  | sed 's/^/  /'

echo
echo "== 4. 数据目录里的文件（有 .ibd 但第 3 步没列出 → 孤儿文件，168 的元凶）"
if [[ -d "$DATA_DIR" ]]; then
  sudo ls -la "$DATA_DIR" \
    | grep -iE "platform_users|tenant_plans|usage_counters|platform_audit" \
    | sed 's/^/  /' || echo "  没有这四张表的文件（好现象）"
else
  echo "  读不到 $DATA_DIR（如果是命名卷，这一步跳过）"
fi

echo
echo "== 5. 迁移记录"
q "SELECT version, applied_at FROM schema_migrations ORDER BY applied_at DESC LIMIT 4;" | sed 's/^/  /'

echo
echo "== 结论怎么读"
echo "  · 第 2 步 ✓ 且第 4 步有孤儿 .ibd → 把那个 .ibd 挪走（sudo mv 到 /tmp），再跑 update.sh"
echo "  · 第 2 步 ✗（也是 168） → 磁盘满 或 data 目录所在文件系统不支持 InnoDB"
echo "  · 第 3 步四张表都在 → 已经是好的，直接重跑迁移即可"
