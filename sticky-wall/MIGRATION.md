# XQFStickyWall · 迁移到新环境

这是一个全新项目：所有标识统一叫 **XQFStickyWall**，没有旧名字的兼容层，也没有历史数据要迁。
换环境就是「起依赖 → 建库建表 → seed → 起三个服务」，空库起步。

## 包里有什么

```
bundle/
├── sticky-wall/          完整源码（web 前台 / admin 管理台 / server / packages / prisma / nginx / compose）
├── deploy/
│   ├── env.production    线上正在用的 .env（含密钥，别提交仓库）
│   ├── deploy.sh         服务器一键部署脚本（解包 → build → up → 重启 nginx）
│   ├── build.sh          只重建镜像并重启
│   └── wall.example.com.conf  宿主机 nginx 站点片段
├── README.md
└── MIGRATION.md
```

## 名字对照

| 用途 | 名字 |
|---|---|
| 项目 / 品牌（标题、导航、邮件主题、发件人） | **XQFStickyWall** |
| npm 根包 | `xqf-sticky-wall` |
| npm workspace 作用域 | `@xqf/*`（web / admin / server / shared / ui-style） |
| MySQL 库 / 用户 | `xqf_sticky_wall` / `xqf` |
| compose 项目 / 容器 / 数据卷前缀 | `xqf-sticky-wall`（compose 里用 `name:` 固定） |
| 服务器部署目录 | `/opt/xqf-sticky-wall` |
| 源码目录（打包时的顶层目录） | `sticky-wall/` |

## 前置条件

- Node.js 22（`node -v` 应为 v22.x）
- MySQL 8.x、Redis 7（本地开发可以直接用 Docker 起）
- 可选：Docker + Docker Compose（部署用）
- 可选：能发信的 SMTP（当前用 resend，`smtp.resend.com:465` SSL）

## 一、本地开发

```bash
cd sticky-wall
npm install                      # 根目录一次装完所有 workspace

# 1) 起依赖（没有本机 MySQL 就用 compose）
docker compose up -d mysql redis

# 2) 环境变量
cp .env.example server/.env      # 或抄 ../deploy/env.production，把密钥换成自己的
#   本地要改：DATABASE_URL / REDIS_URL 指向 127.0.0.1，APP_URL 改成 http://localhost:5173

# 3) 建表 + 种子（只建管理员和公共墙，不造测试账号）
cd server
npx prisma migrate deploy
npx prisma db seed
cd ..

# 4) 三个服务分开起
npm run dev -w server     # http://127.0.0.1:3000
npm run dev -w web        # http://127.0.0.1:5173
npm run dev -w admin      # http://127.0.0.1:5174/admin/
```

数据库要先存在（Prisma 只建表不建库）：

```bash
mysql -h127.0.0.1 -uroot -p -e "CREATE DATABASE xqf_sticky_wall CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
```

## 二、部署（服务器）

> 不想用 Docker：见 **deploy/NATIVE.md**（node + systemd + 宿主机 nginx + 系统 MySQL/Redis），
> 配套文件在 `deploy/native/`。下面这一段是 Docker Compose 的流程。

```bash
# 打包（从 sticky-wall 目录，排除依赖和构建产物）
tar czf xqf-sticky-wall-deploy.tar.gz --exclude='./node_modules' --exclude='*/node_modules' \
  --exclude='./web/dist' --exclude='./admin/dist' --exclude='./.env' --exclude='./server/.env' .
scp xqf-sticky-wall-deploy.tar.gz root@<服务器>:/root/
scp ../deploy/deploy.sh ../deploy/env.production root@<服务器>:/root/

# 服务器上（全新部署）
mkdir -p /opt/xqf-sticky-wall
cp /root/env.production /opt/xqf-sticky-wall/.env   # 线上真实 .env（ADMIN_*/SMTP_* 都在里面）
bash /root/deploy.sh /root/xqf-sticky-wall-deploy.tar.gz
```

要点：
- `deploy.sh` 只在 `.env` 不存在时自己生成；它生成的那份**没有 `ADMIN_*` / `SMTP_*`**（seed 会造一个没密码的 `admin@localhost`、邮件也发不出去），线上一定要先把 `env.production` 放成 `.env`
- compose 里 `name: xqf-sticky-wall` 固定了项目名，容器是 `xqf-sticky-wall-server-1` 这类，数据卷是 `xqf-sticky-wall_mysql_data`
- nginx 映射 `8088:80`（宿主机 80 被宝塔 nginx 占了，deploy.sh 会自动改）
- **重建 server/web/admin 容器后必须 `docker compose restart nginx`**，否则 nginx 缓存的 upstream IP 会 502（deploy.sh 已包含）
- server 容器启动时会自动 `prisma migrate deploy && prisma db seed`，空库也能直接起来

## 三、域名 / 反向代理

线上形态是 `https://wall.example.com`：Cloudflare（或任意 CDN，SSL 用 **Full**）→ 源站 nginx:80 → `127.0.0.1:8088`。
宿主机 nginx（宝塔）的站点配置片段见 `deploy/wall.example.com.conf`（WebSocket 的 `/socket.io/` 单独放行升级）。
换域名只用改 `.env` 的 `APP_URL / ADMIN_URL / CORS_ORIGINS`，前端 API 和 socket 都走相对路径。

## 四、账号与密钥

- 管理员：用户名见 `.env` 的 `ADMIN_USERNAME`（登录框填用户名或邮箱都行），密码见 `ADMIN_PASSWORD`；`deploy/env.production` 里是线上实际值（该文件**不进仓库**）
- 没有预置的测试账号：seed 只建上面这个管理员 + 内置公共墙（固定 id `canvas_public_seed`，`SystemSetting.public_canvas_id` 指向它）
- `env.production` 含 JWT 密钥、数据库密码、SMTP 密码、管理员密码 —— **换环境后建议全部轮换**，尤其是 SMTP key 和 JWT 密钥
- SMTP 发件人必须是发信服务商里验证过的域名（示例用 `no-reply@example.com`），发件人显示名是 `XQFStickyWall`

## 五、几个容易踩的点

1. `seed.ts` 只在账号不存在时创建管理员，不会覆盖已改过的密码；也不会造测试账号
2. 便签内容存在 MySQL（Yjs 文档在内存，重启后从库重建）——**改动过 canvases/notes 相关代码后，重启服务要打开公共墙确认能进去**（曾经因为「带笔迹的便签 + 空 Y.Array」导致 join 失败）
3. 前端 API 走相对路径 `/api`，socket 走 `/socket.io`，所以换域名只需改 `.env` 的 `APP_URL / ADMIN_URL / CORS_ORIGINS`
4. `web`/`admin` 的构建只跑 `vite build`，没有类型检查；`server` 用 `npx tsc --noEmit` 检查
5. 改了 `docker-compose.yml` 里的 `name:` 或换了部署目录名，**数据卷前缀会跟着变**，会变成一套空库：这次是全新项目所以直接重建，以后换成正式数据要先导出再导入
6. 浏览器 localStorage 用 `xqf.showCursors` 记协作光标开关（不做旧键名兼容，第一次进来默认开）
