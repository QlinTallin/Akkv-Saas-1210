#!/bin/sh
# 容器启动时按顺序做三件事：等库 → 迁移 → （可选）种子，然后把进程交出去。
set -e

echo "[entrypoint] 等待 MySQL ${DB_HOST:-db}:${DB_PORT:-3306} …"
i=0
until node -e "
const mysql=require('mysql2/promise');
mysql.createConnection({
  host: process.env.DB_HOST||'db',
  port:Number(process.env.DB_PORT||3306),
  user:process.env.DB_USER,
  password:process.env.DB_PASSWORD,
  connectTimeout:2000,
}).then(c=>c.end()).then(()=>process.exit(0)).catch(()=>process.exit(1));
"; do
  i=$((i+1))
  if [ "$i" -ge 60 ]; then
    echo "[entrypoint] 等不到数据库，退出。检查 DB_HOST/DB_PASSWORD 与 db 容器日志。" >&2
    exit 1
  fi
  sleep 2
done

echo "[entrypoint] 执行迁移（已执行过的文件会跳过）"
node_modules/.bin/tsx scripts/migrate.ts

if [ "${SEED_ON_START:-0}" = "1" ]; then
  echo "[entrypoint] 写入演示数据（幂等，不会重复插入）"
  node_modules/.bin/tsx scripts/seed.ts
fi

echo "[entrypoint] 启动 API：$*"
exec "$@"
