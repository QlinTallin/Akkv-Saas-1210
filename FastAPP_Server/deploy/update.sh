#!/usr/bin/env bash
# 更新已经在跑的 fastapp：解包 → 覆盖文件 → 重建镜像 → 跑自检
#
# 用法（在 NAS 的 SSH 里，解包之后）：
#   sudo bash FastAPP_Server/deploy/update.sh
#
# 它做的事，和你手打一长串命令是一样的，只是不会打错：
#   1. 备份 .env 与 docker-compose.yml（万一新包带了个不一样的，能翻回来）
#   2. 把包里的文件覆盖到 /vol1/apps/fastapp（**不动 .env、不动 data/、不动 node_modules**）
#   3. 检查 package.json 里确实有新脚本（这一步能抓住"包没解开就 build"的坑）
#   4. docker compose up -d --build，等健康检查，打日志
#   5. 调 verify.sh 自检
#
# 注意：脚本自身也在被复制的文件里，跑到一半被覆盖没关系（bash 已把它读进内存）。

set -euo pipefail

# 脚本在 <解包目录>/FastAPP_Server/deploy/update.sh
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP="${APP_DIR:-/vol1/apps/fastapp}"
STAMP="$(date +%Y%m%d-%H%M%S)"

say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
die() { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

say "源目录 $SRC"
say "目标目录 $APP"

[[ -f "$SRC/package.json" ]] || die "在 $SRC 找不到 package.json，你解包的位置不对"
[[ -d "$APP" ]] || die "$APP 不存在。首次安装请看 deploy/飞牛NAS部署.md"

# ------------------------------------------------------------
# 1. 备份两样东西（.env 里有密钥，data 里有数据库，都不该被覆盖）
# ------------------------------------------------------------
say "备份 .env 与 compose 文件"
mkdir -p "$APP/.backup"
for f in .env docker-compose.yml; do
  if [[ -f "$APP/$f" ]]; then
    cp -a "$APP/$f" "$APP/.backup/$f.$STAMP"
    echo "  已备份 $f"
  fi
done

# ------------------------------------------------------------
# 2. 覆盖文件
# ------------------------------------------------------------
say "覆盖代码（保留 .env / data / node_modules / dist）"
if command -v rsync >/dev/null 2>&1; then
  rsync -a \
    --exclude '.env' --exclude '.backup' --exclude 'data' \
    --exclude 'node_modules' --exclude 'dist' --exclude 'uploads' \
    "$SRC"/ "$APP"/
  echo "  用 rsync 同步完成"
else
  # 没有 rsync 就手写一份排除规则，别用 cp -r 裸拷（会把 .env 冲掉）
  ( cd "$SRC" && tar -cf - \
      --exclude='.env' --exclude='.backup' --exclude='data' \
      --exclude='node_modules' --exclude='dist' --exclude='uploads' . ) \
    | ( cd "$APP" && tar -xf - )
  echo "  用 tar 同步完成"
fi

# 注意两件事：
#  1. 脚本是 sudo 跑的，$(id -u) 会是 0。要用 SUDO_UID 拿"真正敲命令的人"，
#     否则文件全变 root:root，你以后不用 sudo 就改不动了。
#  2. **绝对不能 chown data/**：data/mysql 里的文件必须属于容器里的 mysql(999)，
#     被改成 1000 之后 MySQL 读得动、写不动，新建表会报
#     `ERROR 1030 (HY000): Got error 168 ... from storage engine` —— 完全看不出是权限问题。
#     我第一次就是这么踩的，所以这里用 find 把 data 整棵剪掉。
OWNER="${SUDO_UID:-$(id -u)}:${SUDO_GID:-$(id -g)}"
if [[ -d "$APP/data" ]]; then
  find "$APP" -path "$APP/data" -prune -o -exec chown "$OWNER" {} + 2>/dev/null || true
  echo "  文件所有者设为 $OWNER（data/ 保持不动，属于容器内 mysql）"
else
  chown -R "$OWNER" "$APP" 2>/dev/null || true
  echo "  文件所有者设为 $OWNER"
fi

# ------------------------------------------------------------
# 3. 关键检查：文件真的到了，脚本真的在
# ------------------------------------------------------------
say "检查包内容"
grep -q '"platform:create"' "$APP/package.json" \
  || die "package.json 里没有 platform:create —— 覆盖没生效，检查是不是解包到了别的目录"
echo "  ✓ package.json 含 platform:create"
[[ -f "$APP/sql/016_platform.sql" ]] && echo "  ✓ 迁移 016 就位" || die "缺 sql/016_platform.sql"
# 021 建 comic_media（漫展宣传图）：缺了它 API 启动时 site/adminContent 查表会 500，这里先拦住
[[ -f "$APP/sql/021_comic_media.sql" ]] && echo "  ✓ 迁移 021 就位" || die "缺 sql/021_comic_media.sql"
NIMG=$(ls "$APP/public/images" 2>/dev/null | wc -l | tr -d ' ')
echo "  ✓ public/images 有 $NIMG 个图标（应为 8 个，少了大屏预览的 tab 图标会 404）"

# ------------------------------------------------------------
# 4. 重建镜像并等待就绪
# ------------------------------------------------------------
cd "$APP"
say "重建镜像（会重跑 sql 迁移）"
sudo docker compose up -d --build

say "等待 API 起来"
for i in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:3000/api/site/health" >/dev/null 2>&1; then
    echo "  ✓ 第 ${i} 次探测通过"
    break
  fi
  sleep 3
  [[ $i -eq 40 ]] && die "API 60 秒内没起来，看下面的日志"
done

say "迁移与启动日志（最后 40 行）"
sudo docker compose logs --tail=40 api

# ------------------------------------------------------------
# 5. 自检
# ------------------------------------------------------------
say "自检"
bash "$APP/deploy/verify.sh" || true

cat <<EOF

$(printf '\033[1m下一步\033[0m')

  1. 开通平台账号（如果还没开过）：
     cd $APP
     sudo docker compose exec api npm run platform:create -- --phone 你的手机号 --role owner

  2. 小程序预览的图标是挂载的，刷新浏览器即可，不用重建。

EOF
