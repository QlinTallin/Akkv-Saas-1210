#!/usr/bin/env bash
# 发布前清空测试数据（订单 / 客户 / 选片 / 支付等），保留套餐、设备、内容配置与员工账号。
#
# 用法（在应用目录执行，容器名按 docker-compose.yml 为 api）：
#   cd /vol1/apps/fastapp && sudo bash deploy/reset-test-data.sh          # 只 dry-run，看会删多少
#   cd /vol1/apps/fastapp && sudo bash deploy/reset-test-data.sh --yes    # 真正删除
#
# 删除逻辑全部在 scripts/reset-test-data.ts 里，事务包裹、失败回滚；
# uploads 只删数据库记录，磁盘文件需另行清理。
set -euo pipefail

APP="${APP_DIR:-/vol1/apps/fastapp}"
if [[ ! -f "$APP/docker-compose.yml" ]]; then
  echo "✗ $APP 下没有 docker-compose.yml。请把应用目录作为 APP_DIR 传进来："
  echo "   sudo APP_DIR=/vol1/apps/fastapp bash $0"
  exit 1
fi
cd "$APP"

echo "== 先 dry-run：只打印将删除的行数，不会删任何东西 =="
docker compose exec -T api npm run data:reset

if [[ "${1:-}" != "--yes" ]]; then
  echo
  echo "未删除任何数据。确认无误后加 --yes 真正执行："
  echo "   sudo bash deploy/reset-test-data.sh --yes"
  exit 0
fi

echo
echo "############################################################"
echo "#  警告：这会删除全部订单与客户数据（不可恢复，请先备份！）  #"
echo "############################################################"
echo
docker compose exec -T api npm run data:reset -- --yes

echo
echo "== 完成。上传文件的数据库记录已清空，磁盘文件仍在（data/uploads 按需手动清理） =="
