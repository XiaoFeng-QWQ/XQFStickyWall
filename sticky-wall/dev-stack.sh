#!/usr/bin/env bash
# 本地开发栈看护脚本：mysqld / redis / server / web / admin 掉哪个起哪个
# 用法：bash dev-stack.sh   （前台常驻，建议放进后台任务）
export PATH=/workspace/node22/node/bin:/workspace/mysql84/bin:/usr/local/bin:$PATH
APP=/workspace/sticky-wall
RUN=/workspace/mysql84-run
LOG=/tmp/sw
mkdir -p "$LOG"
cd "$APP" || exit 1

up() { curl -s -o /dev/null -m 2 --max-time 2 "$1"; }

start_mysql() {
  timeout 4 mysqladmin --protocol=tcp -h127.0.0.1 -uroot -proot ping >/dev/null 2>&1 && return
  rm -f "$RUN/mysqld.pid" "$RUN/mysql.sock.lock"
  nohup /workspace/mysql84/bin/mysqld --defaults-file="$RUN/my.cnf" >>"$LOG/mysqld.log" 2>&1 &
  echo "$(date +%T) start mysqld"
}

start_redis() {
  timeout 3 redis-cli -p 6380 ping >/dev/null 2>&1 && return
  nohup redis-server --port 6380 --save '' --appendonly no --dir /workspace/redis-merged >>"$LOG/redis.log" 2>&1 &
  echo "$(date +%T) start redis"
}

start_server() {
  up http://127.0.0.1:3000/api/health && return
  nohup npm run dev -w server >>"$LOG/server.log" 2>&1 &
  echo "$(date +%T) start server"
}

start_web() {
  up http://127.0.0.1:5173/ && return
  nohup npm run dev -w web >>"$LOG/web.log" 2>&1 &
  echo "$(date +%T) start web"
}

start_admin() {
  up http://127.0.0.1:5174/admin/ && return
  nohup npm run dev -w admin >>"$LOG/admin.log" 2>&1 &
  echo "$(date +%T) start admin"
}

echo "$(date +%T) watcher up, pid $$"
while true; do
  before=0
  start_mysql; start_redis
  sleep 3
  start_server; start_web; start_admin
  sleep 14
done
