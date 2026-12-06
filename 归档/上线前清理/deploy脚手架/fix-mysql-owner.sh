#!/usr/bin/env bash
# 修 MySQL 数据目录属主
#
# 症状：CREATE TABLE 报 `ERROR 1030 (HY000): Got error 168 - 'Unknown (generic) error
#       from engine' from storage engine`，而"查、改"都正常。
# 原因：data/mysql 的属主被改成了宿主机用户（1000），而容器里的 mysqld 用 uid 999 跑，
#       读得动、写不动 —— 所以只有"新建表"会失败，且报错完全看不出是权限问题。
#       （update.sh 第一版有个坑：chown -R 整个目录，把 data 也chown 了，确实是我的锅）
#
# 用法：
#   sudo bash deploy/fix-mysql-owner.sh                      # 只修属主 + 验证
#   sudo bash deploy/fix-mysql-owner.sh --retry-016          # 修完顺便重跑 016 迁移
#
# 第二个参数可指定应用目录：sudo bash deploy/fix-mysql-owner.sh /vol1/apps/fastapp --retry-016

set -uo pipefail

APP="/vol1/apps/fastapp"
RETRY=0
for a in "$@"; do
  case "$a" in
    --retry-016) RETRY=1 ;;
    *) [[ -d "$a" ]] && APP="$a" ;;
  esac
done

if [[ ! -f "$APP/docker-compose.yml" ]]; then
  echo "✗ $APP 下没有 docker-compose.yml；用法：sudo bash $0 /vol1/apps/fastapp [--retry-016]"
  exit 1
fi
cd "$APP" || exit 1
# shellcheck disable=SC1091
set -a; . ./.env; set +a

echo "应用目录：$APP"
echo
echo "== 1. 容器里 mysqld 用的是哪个 uid"
OWNER=$(sudo docker compose exec -T db stat -c '%u:%g' /var/lib/mysql 2>/dev/null | tr -d '\r')
if [[ -z "$OWNER" ]]; then
  echo "✗ 读不到容器内 /var/lib/mysql 的属主，先确认 db 容器在跑：sudo docker compose ps"
  exit 1
fi
echo "  mysql 容器内的属主：$OWNER"

echo
echo "== 2. 宿主数据目录现在的属主"
sudo stat -c '  %U:%G (%u:%g)  %n' "$APP/data/mysql" 2>/dev/null || echo "  没有 $APP/data/mysql（可能是命名卷）"

echo
echo "== 3. 改回容器用户的属主"
if [[ -d "$APP/data/mysql" ]]; then
  sudo chown -R "$OWNER" "$APP/data/mysql"
  sudo stat -c '  %U:%G (%u:%g)  %n' "$APP/data/mysql"
else
  echo "  目录不存在，跳过（命名卷不需要改）"
fi

echo
echo "== 4. 验证：现在能建表了吗"
PROBE="_probe_$RANDOM"
OUT=$(sudo docker compose exec -T db mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -B "${DB_NAME:-fastapp}" \
  -e "CREATE TABLE $PROBE (id INT) ENGINE=InnoDB; DROP TABLE $PROBE;" 2>&1)
if [[ "$OUT" == *168* || "$OUT" == *1030* ]]; then
  echo "  ✗ 还是不行。这说明不是属主问题，而是磁盘/文件系统层面的限制。"
  echo "    报错：$OUT"
  echo "    下一步：把这段发给我，我改用"平台层独立库/独立容器"的方案。"
  exit 1
fi
echo "  ✓ 建表正常，权限问题已修好"

if [[ "$RETRY" -eq 1 ]]; then
  echo
  echo "== 5. 把 016 从"已执行"里去掉，让它重跑一次"
  sudo docker compose exec -T db mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "${DB_NAME:-fastapp}" \
    -e "DELETE FROM schema_migrations WHERE version = '016_platform.sql';"
  echo "  ✓ 已删除记录"
  echo
  echo "== 6. 重启 api（会重新跑迁移）"
  sudo docker compose up -d
  sleep 8
  sudo docker compose logs --tail=50 api | grep -E "migrate|016|启动|错误|表" || true
  echo
  echo "  看到「执行 016_platform.sql … 完成」「当前共 28 张表」就是成功了。"
  echo "  然后：sudo docker compose exec api npm run platform:create -- --phone 你的手机号 --role owner"
fi
