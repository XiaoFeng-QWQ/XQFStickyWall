#!/usr/bin/env bash
# 不用 Docker 的更新脚本（在服务器上跑）：装依赖 → 迁移 → 构建前端 → 发布静态文件 → 重启 API
# 用法：bash deploy/native/update.sh
#   代码已经就位（git pull 或 rsync 上传）之后再跑；失败会在任何一步 set -e 退出，不会留半套
# 可覆盖的环境变量：APP / SRC / WWW / SERVICE / SKIP_GIT
set -euo pipefail

APP=${APP:-/opt/xqf-sticky-wall}
SRC=${SRC:-$APP/sticky-wall}
WWW=${WWW:-/var/www/xqf}
SERVICE=${SERVICE:-xqf-sticky-wall}
WEB_USER=${WEB_USER:-www-data}     # nginx 的 worker 用户，Debian/Ubuntu 是 www-data

[ -d "$SRC" ] || { echo "找不到源码目录：$SRC"; exit 1; }
command -v rsync >/dev/null || { echo "需要 rsync：sudo apt install -y rsync"; exit 1; }

cd "$SRC"

if [ -z "${SKIP_GIT:-}" ] && [ -d .git ]; then
  echo "== git pull =="
  git pull --ff-only
fi

echo "== 装依赖（workspace 一次装完，vite/tsx/prisma 都在 devDependencies，别加 --omit=dev）=="
npm ci --no-audit --no-fund

echo "== Prisma generate + migrate =="
(cd server && npx prisma generate && npx prisma migrate deploy)

echo "== 构建前端 =="
npm run build

echo "== 发布静态文件到 $WWW =="
sudo install -d "$WWW"
# web/dist 覆盖 $WWW，但不能删掉 admin/ 子目录
sudo rsync -a --delete --exclude '/admin/' web/dist/ "$WWW"/
sudo rsync -a --delete admin/dist/ "$WWW"/admin/
sudo chown -R "$WEB_USER:$WEB_USER" "$WWW"

echo "== 重启 API + reload nginx =="
sudo systemctl restart "$SERVICE"
sudo systemctl reload nginx

echo "== 健康检查 =="
for _ in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
    echo "OK：http://127.0.0.1:3000/api/health"
    exit 0
  fi
  sleep 1
done

echo "健康检查失败，看日志：sudo journalctl -u $SERVICE -n 100 --no-pager"
exit 1
