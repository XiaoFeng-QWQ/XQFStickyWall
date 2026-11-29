#!/usr/bin/env bash
# 在服务器上执行：把 /root/xqf-sticky-wall-deploy.tar.gz 解到 /opt/xqf-sticky-wall 并滚动更新
# 用法：bash deploy.sh [/root/xqf-sticky-wall-deploy.tar.gz]
set -euo pipefail
SRC=${1:-/root/xqf-sticky-wall-deploy.tar.gz}
APP=/opt/xqf-sticky-wall

[ -f "$SRC" ] || { echo "找不到源码包：$SRC"; exit 1; }
mkdir -p "$APP"

# .env 只在首次生成；重复生成会换掉数据库密码，导致连不上已有数据卷
if [ ! -f "$APP/.env" ]; then
  MYSQL_PW=$(openssl rand -hex 16)
  MYSQL_ROOT_PW=$(openssl rand -hex 16)
  ACCESS=$(openssl rand -hex 32)
  REFRESH=$(openssl rand -hex 32)
  cat > "$APP/.env" <<ENV
MYSQL_ROOT_PASSWORD=$MYSQL_ROOT_PW
MYSQL_DATABASE=xqf_sticky_wall
MYSQL_USER=xqf
MYSQL_PASSWORD=$MYSQL_PW
DATABASE_URL="mysql://xqf:$MYSQL_PW@mysql:3306/xqf_sticky_wall?charset=utf8mb4"
REDIS_URL=redis://redis:6379
JWT_ACCESS_SECRET=$ACCESS
JWT_REFRESH_SECRET=$REFRESH
JWT_ACCESS_TTL=15m
JWT_REFRESH_TTL_DAYS=30
PORT=3000
# 改成你的域名 / IP：反代走 HTTPS 就写 https://wall.example.com
APP_URL=http://YOUR_SERVER_IP:8088
ADMIN_URL=http://YOUR_SERVER_IP:8088/admin
CORS_ORIGINS=http://YOUR_SERVER_IP:8088
ENV
  echo "[init] 已生成 $APP/.env"
else
  echo "[keep] 复用已有 $APP/.env"
fi

cd "$APP"
tar xzf "$SRC" --strip-components=1

# 宿主机 80 端口被宝塔 nginx 占用，compose 里的 nginx 统一映射到 8088
sed -i 's|ports: \["80:80"\]|ports: ["8088:80"]|' docker-compose.yml
grep -q '8088:80' docker-compose.yml || { echo "端口映射修改失败，检查 docker-compose.yml"; exit 1; }

echo "=== build ==="
docker compose build
echo "=== up ==="
docker compose up -d
# 重建容器后 IP 变了，nginx 缓存的 upstream 会 502，必须重启
docker compose restart nginx
echo "=== ps ==="
docker compose ps
