#!/usr/bin/env bash
# 在服务器 /opt/xqf-sticky-wall 下重建镜像并重启
# 用法：bash build.sh [server|web|admin ...]  不带参数=三个都重建
set -euo pipefail
cd /opt/xqf-sticky-wall
services="${*:-server web admin}"
echo "=== build: $services ==="
docker compose build $services
echo "=== up ==="
docker compose up -d
docker compose restart nginx
docker compose ps
