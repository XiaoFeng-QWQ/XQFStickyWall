# 不用 Docker 部署 XQFStickyWall

一支 `node` 进程 + 宿主机 MySQL/Redis + nginx 托管静态文件。下面以 Ubuntu 22.04/24.04 为例，
CentOS 只需把 `apt` 换成 `dnf`、服务名 `mysql` → `mysqld`、nginx 用户仍是 `nginx`（改 `WEB_USER`）。

```
浏览器 ──HTTPS──> nginx ──┬─ /            → /var/www/xqf/index.html          （前台静态）
                          ├─ /admin/      → /var/www/xqf/admin/index.html    （管理台静态）
                          ├─ /api/        → 127.0.0.1:3000                   （Express）
                          └─ /socket.io/  → 127.0.0.1:3000                   （Socket.IO，WebSocket 升级）
                                                    │
                                      MySQL 8 + Redis 7（都只听 127.0.0.1）
```

和 Docker 版的区别只有“谁来做这些事”，业务代码一行不用改：

| 事情 | Docker 版 | 裸机版 |
|---|---|---|
| 反向代理 / 静态文件 | compose 里的 `nginx` / `web` / `admin` 容器 | 宿主机 nginx 直接托管 `web/dist`、`admin/dist` |
| API 进程 | `server` 容器 | systemd 托管 `node --import tsx src/main.ts` |
| MySQL / Redis | compose 的 `mysql` / `redis` 容器 + 数据卷 | 系统服务 `mysql` / `redis-server` |
| 建表 / 种子 | 容器启动时自动 `migrate deploy && db seed` | 部署时手工跑一次（升级时只跑 `migrate deploy`） |
| 优雅退出 | `stop_grace_period: 25s` | systemd `TimeoutStopSec=45`（见下） |
| 部署目录 | `/opt/xqf-sticky-wall` | 一样（下文的 `APP`） |

> 不要开多实例：Socket.IO 没接 Redis adapter，多个 node 进程之间不会互相广播。
> 要横向扩，得先加 `@socket.io/redis-adapter` + sticky session，这一步没做。

## 0. 前置条件

- Node.js **22**（`node -v` = v22.x）
- nginx 1.18+
- MySQL **8.x**、Redis 7
- 一个域名（下文用 `wall.example.com` 占位）

## 1. 系统依赖 + 用户 + 目录

```bash
# Node 22（NodeSource；已经装好可跳过）
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt update
sudo apt install -y nodejs nginx mysql-server redis-server rsync curl git

# 跑 API 的专用账号（不给登录 shell）
sudo useradd -r -m -d /opt/xqf-sticky-wall -s /usr/sbin/nologin xqf

# 代码（git 或 rsync 上传都行）
sudo mkdir -p /opt/xqf-sticky-wall
sudo git clone <你的仓库地址> /opt/xqf-sticky-wall
# 或者本机打包：rsync -az --exclude node_modules --exclude web/dist --exclude admin/dist ./ root@host:/opt/xqf-sticky-wall/
sudo chown -R xqf:xqf /opt/xqf-sticky-wall

# 静态文件目录（nginx 用）
sudo mkdir -p /var/www/xqf
```

## 2. 数据库

```bash
sudo mysql <<'SQL'
CREATE DATABASE IF NOT EXISTS xqf_sticky_wall
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'xqf'@'127.0.0.1' IDENTIFIED BY '换成强密码';
GRANT ALL PRIVILEGES ON xqf_sticky_wall.* TO 'xqf'@'127.0.0.1';
FLUSH PRIVILEGES;
SQL
```

- 只授权**这一个库**，不要用 root 跑应用。
- 字符集必须是 `utf8mb4`，否则中文便签会变问号。
- MySQL 8 默认 `bind-address=127.0.0.1`，保持默认即可（应用和库同机）。

Redis 默认只听 127.0.0.1，够用；想加密码就在 `/etc/redis/redis.conf` 设 `requirepass`，
然后 `REDIS_URL=redis://:密码@127.0.0.1:6379`。Redis 只放“谁在线 / 光标”，丢了不影响便签。

## 3. 环境变量（`server/.env`）

`server/src/config/env.ts` 用 `dotenv` 从**进程工作目录**读 `.env`，systemd 的服务目录就是 `server/`，
所以文件放 `server/.env`，同时给 systemd 当 `EnvironmentFile` 用（dotenv 不会覆盖已有变量，两边一致就不会打架）。

```bash
sudo -u xqf cp /opt/xqf-sticky-wall/sticky-wall/.env.example /opt/xqf-sticky-wall/sticky-wall/server/.env
sudo -u xqf nano /opt/xqf-sticky-wall/sticky-wall/server/.env
sudo chown xqf:xqf /opt/xqf-sticky-wall/sticky-wall/server/.env
sudo chmod 600 /opt/xqf-sticky-wall/sticky-wall/server/.env
```

生产环境必须改的：

| 变量 | 填什么 | 说明 |
|---|---|---|
| `DATABASE_URL` | `mysql://xqf:密码@127.0.0.1:3306/xqf_sticky_wall?charset=utf8mb4` | 密码里有 `@ : / #` 要 URL 编码 |
| `REDIS_URL` | `redis://127.0.0.1:6379`（有密码 `redis://:密码@127.0.0.1:6379`） | |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | `openssl rand -hex 32` 各生成一个 | 至少 16 字符，**换了这个所有人要重新登录** |
| `APP_URL` | `https://wall.example.com` | 邮件里的验证码页面 / 重置链接、OAuth 回调都拼它 |
| `ADMIN_URL` | `https://wall.example.com/admin` | 目前代码没实际用到，但 env 校验要求存在 |
| `CORS_ORIGINS` | `https://wall.example.com` | 同域反代其实用不上，但默认值是 localhost，不设会挡掉自己的请求 |
| `HOST` | `127.0.0.1` | **裸机建议设这个**，3000 端口只让本机 nginx 访问（默认 `0.0.0.0` 是给容器用的） |
| `PORT` | `3000` | 和 nginx 的 `proxy_pass` 对上 |
| `ADMIN_USERNAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | 你的管理员账号 | 只有 seed 第一次创建时生效，之后改密码不会被覆盖 |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS` | resend 等 SMTP | 不配就不发信，只把验证码 / 重置链接打进日志（本地联调用） |
| `MAIL_FROM` / `MAIL_FROM_NAME` | 已验证的发信域名 / `XQFStickyWall` | 发件人显示名 |
| `EMAIL_CODE_TTL_MINUTES` / `EMAIL_CODE_RESEND_SECONDS` / `EMAIL_CODE_MAX_ATTEMPTS` | 默认 `10` / `60` / `5` | 注册验证码有效期（分钟）、同邮箱重发间隔（秒）、最多输错次数 |

## 4. 建表 + 管理员

```bash
cd /opt/xqf-sticky-wall/sticky-wall
sudo -u xqf npm ci                 # workspace 一次装完；不要加 --omit=dev，vite/prisma/tsx 都在 devDependencies
sudo -u xqf sh -c 'cd server && npx prisma generate && npx prisma migrate deploy && npx prisma db seed'
```

`db seed` 只做两件事：按 `ADMIN_*` 建管理员（已存在就完全不动）、建内置公共墙 `canvas_public_seed`
和两张欢迎便签，并把 `SystemSetting.public_canvas_id` 指过去。**不跑 seed 就没有管理员能登录。**

## 5. 构建前端 + 发布静态文件

```bash
cd /opt/xqf-sticky-wall/sticky-wall
sudo -u xqf npm run build           # web/dist + admin/dist

sudo install -d /var/www/xqf
sudo rsync -a --delete --exclude '/admin/' web/dist/ /var/www/xqf/
sudo rsync -a --delete admin/dist/ /var/www/xqf/admin/
sudo chown -R www-data:www-data /var/www/xqf
```

前台用 `/`（Vite base `/`），管理台用 `/admin/`（Vite base `/admin/`），所以 `admin` 必须放在 `admin/` 子目录里。

## 6. systemd 托管 API

```bash
sudo cp deploy/native/xqf-sticky-wall.service /etc/systemd/system/
sudo nano /etc/systemd/system/xqf-sticky-wall.service   # 改 ExecStart 的 node 路径：which node
sudo systemctl daemon-reload
sudo systemctl enable --now xqf-sticky-wall
sudo systemctl status xqf-sticky-wall --no-pager
curl -s http://127.0.0.1:3000/api/health        # {"ok":true}
```

两个关键点：

- **`TimeoutStopSec=45`**：便签落库有 500ms 去抖，`systemctl stop/restart` 时 `shutdown.ts` 会先 `io.close()`
  再 `flushAll()`（最多 8s）。给到 45s 是为了让 SIGTERM 走完，别用 `kill -9`，不然最后半秒的便签会丢。
- **`ExecStart=/usr/bin/node --import tsx src/main.ts`**：server 的 tsconfig 是 `noEmit` + `moduleResolution: Bundler`，
  不做 JS 编译，运行时直接用 tsx（Docker 镜像也是这么跑的）。

## 7. nginx

```bash
sudo cp deploy/native/nginx-site.conf /etc/nginx/sites-available/xqf-sticky-wall
sudo nano /etc/nginx/sites-available/xqf-sticky-wall     # 改 server_name
sudo ln -s /etc/nginx/sites-available/xqf-sticky-wall /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

配置里已经处理好的四件事：

1. **SPA history 路由**：`try_files $uri $uri/ /index.html`，`/admin/` 回 `/admin/index.html`，刷新子路由不会 404
2. **Socket.IO 升级**：`Upgrade` / `Connection` 头 + `proxy_buffering off` + 3600s 超时，不加这些进墙会一直转圈
3. **缓存**：`/assets/*` 和 `/admin/assets/*` 带 hash 长缓存，`index.html` 强制 `no-store`，发版不会拿到旧 chunk
4. **上传上限** 8m（便签是 JSON，正常用不到）

如果这台机器 80 端口已经被别的站点占了，就把 `listen 80` 换掉，或者干脆再加一层反代。

## 8. HTTPS

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d wall.example.com        # 自动改 443 + 80 跳转
sudo systemctl enable --now certbot.timer       # 自动续期
```

用 Cloudflare 的话：把 SSL 模式设成 **Full（严格）**，别用 Flexible（源站明文，JWT 走明文）。
云朵开着时记得 WebSocket 是支持的，不需要额外开关。

## 9. 验收清单

```bash
curl -s https://wall.example.com/api/health                    # {"ok":true}
curl -sI https://wall.example.com/ | head -1                   # 200
curl -sI https://wall.example.com/admin/ | head -1             # 200
curl -s https://wall.example.com/api/public/canvas             # 公共墙 JSON（说明 seed + DB 通）
sudo journalctl -u xqf-sticky-wall -n 50 --no-pager            # 没有 redis/mysql 连接报错
```

浏览器里再确认四件事：登录 → 大厅 → 进墙（先看到「正在把这面墙摊开…」）→ 贴一张；
另开一个隐身窗口同账号进同一面墙，两端拖便签 / 贴新便签能实时看到（说明 WebSocket 通了）。

## 10. 日常运维

**更新**（代码已就位后）：

```bash
cd /opt/xqf-sticky-wall
bash sticky-wall/deploy/native/update.sh
```

脚本做了：`npm ci` → `prisma generate && migrate deploy` → `npm run build` → rsync 到 `/var/www/xqf`
→ `systemctl restart` → `reload nginx` → 健康检查（失败会打印看日志的命令）。

**回滚**：`git checkout <上一个版本>` → 再跑一次 `update.sh`。
Prisma 的迁移只向前，回滚代码前先 `mysqldump` 备份；数据里有新表/新列的旧代码一般还能跑，反之不行。

**备份**（便签在 MySQL，Yjs 文档只是内存缓存，重启会从库重建，所以**备份库就够了**）：

```bash
# /etc/cron.d/xqf-backup
0 3 * * * root mysqldump -uroot -p"$(cat /root/.mysql-root-pw)" --single-transaction --quick \
  --default-character-set=utf8mb4 xqf_sticky_wall | gzip > /var/backups/xqf-$(date +\%F).sql.gz
0 4 * * * root find /var/backups -name 'xqf-*.sql.gz' -mtime +14 -delete
```

**日志**：`journalctl -u xqf-sticky-wall -f`；nginx 在 `/var/log/nginx/`。
**防火墙**：只放 80/443；`HOST=127.0.0.1` + MySQL/Redis 只听本机就够了，`ufw` 是第二道保险。

## 11. 常见坑

| 现象 | 原因 / 处理 |
|---|---|
| 页面 502 | node 没起来或端口不对：`systemctl status`、`curl 127.0.0.1:3000/api/health`、核对 `PORT` 和 `proxy_pass` |
| 首页能开，进墙一直「正在把这面墙摊开…」 | `/socket.io/` 没放行升级：检查 `map` 变量、`Upgrade`/`Connection` 头、`proxy_buffering off` |
| 发版后白屏 / 旧页面报 chunk 404 | `index.html` 被缓存了：确认站点配置里 `= /index.html` 的 `no-store` 生效 |
| 登录 401 / OAuth 回调报错 | `APP_URL` 和实际域名不一致；`CORS_ORIGINS` 还是默认 localhost |
| 中文变问号 | 库/表不是 `utf8mb4`（建库那步漏了） |
| `prisma migrate deploy` 报 P1001 | MySQL 没起 / 只监听 localhost 而 `DATABASE_URL` 写的是别的地址 / 密码错 |
| 改了 `.env` 不生效 | 忘了 `systemctl restart xqf-sticky-wall`；dotenv 只在进程启动时读一次 |
| 重启后“丢了”最后几条便签 | 用了 `kill -9` 或 `TimeoutStopSec` 太小，`flushAll` 没跑完 |
| 前端构建内存不够（1G 小机器） | `NODE_OPTIONS=--max-old-space-size=1024 npm run build` |
