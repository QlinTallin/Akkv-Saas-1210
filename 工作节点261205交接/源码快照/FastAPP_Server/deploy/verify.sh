#!/usr/bin/env bash
# 部署自检：一条命令回答"这次到底成功没有"
#
# 用法：sudo bash deploy/verify.sh        （在 /vol1/apps/fastapp 下）
#
# 每一项都只回答 PASS / FAIL，FAIL 时给一句"怎么办"。
# 设计原则：不修改任何东西，只读；可以随时跑。

set -uo pipefail

APP="${APP_DIR:-$(pwd)}"
cd "$APP" || { echo "✗ 目录不存在：$APP"; exit 1; }

PASS=0
FAIL=0
pass() { printf '  \033[32m✓\033[0m %s\n' "$1"; PASS=$((PASS + 1)); }
fail() { printf '  \033[31m✗\033[0m %s\n     ↳ %s\n' "$1" "$2"; FAIL=$((FAIL + 1)); }
section() { printf '\n\033[1m%s\033[0m\n' "$*"; }

# 从 .env 里读密码，别让用户在命令行里再输一遍
if [[ -f .env ]]; then
  # shellcheck disable=SC1091
  set -a; . ./.env; set +a
fi
DB_PASS="${DB_PASSWORD:-}"
DB_NAME="${DB_NAME:-fastapp}"
DB_USER="${DB_USER:-fastapp}"

section "1. 容器"
if sudo docker compose ps --format '{{.Service}} {{.State}}' 2>/dev/null | grep -q '^api .*running'; then
  pass "api 容器在运行"
else
  fail "api 容器没在运行" "sudo docker compose up -d --build && sudo docker compose logs --tail=40 api"
fi
if sudo docker compose ps --format '{{.Service}} {{.State}}' 2>/dev/null | grep -q '^db .*running'; then
  pass "db 容器在运行"
else
  fail "db 容器没在运行" "sudo docker compose logs --tail=40 db"
fi

section "2. 接口"
if curl -fsS http://127.0.0.1:3000/api/site/health >/dev/null 2>&1; then
  pass "健康检查 /api/site/health 通"
else
  fail "健康检查不通" "看 docker compose logs api；刚重启时可能还在跑迁移，等 30 秒再试"
fi
CODE=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/platform/me 2>/dev/null || echo 000)
if [[ "$CODE" == "401" ]]; then
  pass "平台接口已挂载（无令牌返回 401，符合预期）"
elif [[ "$CODE" == "404" ]]; then
  fail "平台接口 404 —— 镜像还是旧的" "确认解包后重建：sudo docker compose up -d --build"
else
  fail "平台接口返回 $CODE（预期 401）" "看 docker compose logs --tail=40 api"
fi

section "3. 数据库"
TABLES=$(sudo docker compose exec -T db mysql -u"$DB_USER" -p"$DB_PASS" -N -B \
  -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$DB_NAME'" 2>/dev/null | tr -d '\r')
if [[ -z "$TABLES" ]]; then
  fail "连不上数据库或查不到表数" "sudo docker compose logs --tail=30 db；确认 .env 里 DB_PASSWORD 与 MYSQL_ROOT_PASSWORD 对得上"
elif [[ "$TABLES" -ge 28 ]]; then
  pass "表数 $TABLES（≥28，016 已执行）"
else
  fail "表数只有 $TABLES（应 ≥28）—— 016_platform.sql 没跑" \
       "sudo docker compose exec api node -e \"require('child_process').execSync('ls sql')\" 或直接：sudo docker compose restart api 后看日志里的 migrate 行"
fi

HAS_PLATFORM=$(sudo docker compose exec -T db mysql -u"$DB_USER" -p"$DB_PASS" -N -B \
  -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$DB_NAME' AND table_name='platform_users'" 2>/dev/null | tr -d '\r')
[[ "$HAS_PLATFORM" == "1" ]] && pass "platform_users 表存在" || fail "platform_users 表不存在" "016 迁移没跑完，看 api 日志"

section "4. 静态资源（小程序预览的 tab 图标）"
NIMG=$(ls public/images 2>/dev/null | wc -l | tr -d ' ')
if [[ "$NIMG" -ge 8 ]]; then
  pass "public/images 有 $NIMG 个图标"
else
  fail "public/images 只有 $NIMG 个（应 ≥8）" "包没解全：重新 tar -xzf 后 rsync 到 $APP（update.sh 会做）"
fi
ICON_CODE=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/static/images/home_unselected.png 2>/dev/null || echo 000)
[[ "$ICON_CODE" == "200" ]] && pass "/static/images/home_unselected.png 返回 200" \
  || fail "图标返回 $ICON_CODE（应 200）" "宿主 public/ 是挂载进容器的，确认文件在 $APP/public/images 下"

section "5. 平台账号"
NPLAT=$(sudo docker compose exec -T db mysql -u"$DB_USER" -p"$DB_PASS" -N -B \
  -e "SELECT COUNT(*) FROM $DB_NAME.platform_users" 2>/dev/null | tr -d '\r')
if [[ -z "$NPLAT" ]]; then
  fail "查不到 platform_users" "同上，先确认迁移"
elif [[ "$NPLAT" -ge 1 ]]; then
  pass "已有 $NPLAT 个平台账号"
else
  fail "还没有平台账号，登录会 403 NOT_PLATFORM_USER" \
       "sudo docker compose exec api npm run platform:create -- --phone 你的手机号 --role owner"
fi

section "结果"
printf '  通过 %d 项，失败 %d 项\n\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]] || exit 1
