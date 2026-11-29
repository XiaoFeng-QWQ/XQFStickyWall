# XQFStickyWall（留言墙）

> 多人实时协作的无限画布留言墙：贴便签、随手画、一起看。

**在线体验：<https://wall.xfcode.top>** —— 免登录可看公共墙，登录就能贴；宣传片见 [docs/promo](docs/promo)。

米白纸底 + 手绘便签风。一张无限画布上贴便签，便签里能写文字、也能用笔刷随手画；
同一个链接多端实时同步，谁在线、光标停在哪都看得见。

![XQFStickyWall 画布](docs/screenshot-wall.jpg)

## 特性

- **无限画布**：平移 / 滚轮缩放 / 双指捏合，可视区裁剪（Quadtree）+ 低缩放 LOD，2000 张便签只渲染约 30 张
- **便签**：文字编辑、6 色莫兰迪色板、旋转 / 缩放 / 层级、SVG 笔刷与橡皮；新建和删除各有一段克制的动效
- **实时协作**：Socket.IO 广播 + 服务端权威（同字段 LWW），便签、笔迹、在线状态、协作光标多端一致；断线自动重连
- **权限**：墙主 / 编辑者 / 只读；游客可看公共墙；公开墙可设「登录用户即可写」；成员与邀请在侧栏管理
- **管理台**：`/admin/` 仪表盘、用户、画布、举报、配置、审计日志
- **两套部署**：Docker Compose 一把梭；或者不用 Docker，systemd + nginx + 宿主机 MySQL/Redis

## 技术栈

| 层 | 选型 |
|---|---|
| 前端 | Vue 3 + TypeScript + Vite + Pinia + Vue Router（`web/` 前台，`admin/` 管理台） |
| 画布 | SVG + 视口裁剪 + Quadtree + LOD |
| 服务端 | Node.js 22 + Express + Socket.IO + Yjs（**仅服务端**当内存文档容器） |
| 存储 | MySQL 8 + Prisma；Redis（在线状态 / 光标） |
| 认证 | JWT（access 15m + refresh 30d，refresh 落库可吊销）+ GitHub / Microsoft OAuth |
| 部署 | Docker Compose；或 systemd + nginx + 宿主机 MySQL/Redis |

## 架构

```
浏览器 ──HTTP/WS──> nginx ──┬─ /            → web（Vite 构建的静态文件）
                             ├─ /admin/      → admin（Vite 构建，base=/admin/）
                             ├─ /api/        → Express
                             └─ /socket.io/  → Socket.IO
                                                 │
                                   MySQL 8（便签 / 账号 / 审计）
                                   Redis（在线状态 / 光标）
```

协作不是客户端 CRDT：前端只发事件（`note:create/update/move/delete`、`note:stroke`…），
服务端改内存里的 Yjs 文档、广播补丁，并按 500ms 去抖增量落库；冲突按服务端收到的顺序 LWW。
所以服务端是唯一事实来源，重启后从 MySQL 重建内存文档。

## 目录结构

```
XQFStickyWall/
├── sticky-wall/            # 源码（npm workspace）
│   ├── packages/shared     # 前后端共享类型 + 事件协议
│   ├── packages/ui-style   # 草稿风设计令牌（.card / .btn / .tag / .field + 动效）
│   ├── server/             # Express + Socket.IO + Prisma + Yjs
│   ├── web/                # 前台
│   └── admin/              # 管理台
├── deploy/                 # 部署：Docker 脚本、env、nginx 片段、裸机方案
│   └── native/             # 不用 Docker：systemd unit + nginx + 更新脚本
├── docs/                   # 截图
├── MIGRATION.md            # 包结构 / 本地开发 / 部署 / 踩坑
└── README.md
```

## 本地开发

前置：Node.js 22、MySQL 8、Redis 7（本机或 Docker 都行）。

```bash
cd sticky-wall
npm install                       # 根目录一次装完所有 workspace

# 1) 依赖服务（本机没有就用 Docker 起）
docker compose up -d mysql redis

# 2) 环境变量：复制一份，把 DATABASE_URL / REDIS_URL 改成 127.0.0.1，APP_URL 改 http://localhost:5173
cp .env.example server/.env

# 3) 建库 + 建表 + 种子（种子只建管理员和公共墙，不造测试账号）
mysql -uroot -p -e "CREATE DATABASE xqf_sticky_wall CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
cd server && npx prisma migrate deploy && npx prisma db seed && cd ..

# 4) 三个服务分开起（也可以回到仓库根目录用 npm run dev:server 等）
npm run dev -w server     # http://127.0.0.1:3000  API + Socket.IO
npm run dev -w web        # http://127.0.0.1:5173  前台
npm run dev -w admin      # http://127.0.0.1:5174/admin/  管理台
```

管理员账号来自 `server/.env` 的 `ADMIN_USERNAME / ADMIN_EMAIL / ADMIN_PASSWORD / ADMIN_NAME`，
`db seed` 只在账号不存在时创建，之后改密码不会被覆盖。公共墙免登录可看：<http://127.0.0.1:5173/public>。

## 第三方登录（GitHub / Microsoft）

不配也能用，只是登录页不显示对应按钮；两个 provider 各自独立，配一个显示一个。回调地址都拼 `APP_URL`：

1. **GitHub**：到 <https://github.com/settings/developers> 创建 OAuth App（Settings → Developer settings → OAuth Apps → New OAuth App）
   - Homepage URL：`APP_URL`
   - Authorization callback URL：`APP_URL/api/auth/github/callback`
   - Client ID / secret 填到 `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`
2. **Microsoft**：到 <https://go.microsoft.com/fwlink/?linkid=2083908> 注册应用（Entra 管理中心 → 应用注册 → 新注册 → 身份验证 → 添加平台「Web」）
   - 重定向 URI：`APP_URL/api/auth/microsoft/callback`
   - Client ID / 客户端密码填到 `MICROSOFT_CLIENT_ID` / `MICROSOFT_CLIENT_SECRET`
   - `MICROSOFT_TENANT` 默认 `common`（个人账号 + 多租户）；只给公司内部用可填租户 ID 或域名

重启 server 后登录页/注册页自动出现按钮；已登录用户可在「设置 → 第三方账号」绑定 / 解绑（没有密码的账号不允许解绑最后一个绑定，避免进不来）。

流程：授权码 + PKCE(S256)；`state` 存 Redis（10 分钟、用后即删）并同时种一份 HttpOnly Cookie（回调时两边比对，防 login CSRF）；登录结果不把 JWT 拼在 URL 上，而是发一个 60 秒一次性 code，前端 `POST /api/auth/oauth/exchange` 换取。只接受 provider 验证过的邮箱，同邮箱的已有账号会被直接合并；GitHub 私有邮箱会走 `/user/emails` 取 primary + verified。绑定复用同一套 state/PKCE，只是 state 里多带当前用户 id。

> 本地调试时回调地址是 `APP_URL`（默认 `http://localhost:5173`）+ `/api/auth/...`，`/api` 由 Vite 代理到 3000；在 GitHub / Entra 后台登记的回调地址必须和它逐字符一致。

## 部署

两套方案，业务代码不用改：

**Docker Compose**（`sticky-wall/docker-compose.yml` + `deploy/deploy.sh`）：

```bash
cd sticky-wall
cp .env.example .env            # 填密钥
docker compose up -d --build    # web:80  admin:/admin/  api:/api  ws:/socket.io
```

**不用 Docker**（systemd + nginx + 宿主机 MySQL/Redis）：见 [deploy/NATIVE.md](deploy/NATIVE.md)，
配套 `deploy/native/`（systemd unit、nginx 站点配置、更新脚本）。

两种方式都要注意：重建容器 / 重启进程后 `nginx` 要 reload（否则缓存的 upstream 走 502）；
`migrate deploy` 只向前，回滚代码前先备份库。

## 环境变量

完整清单见 [`sticky-wall/.env.example`](sticky-wall/.env.example)，生产必须改的几项：

| 变量 | 说明 |
|---|---|
| `DATABASE_URL` | `mysql://用户:密码@127.0.0.1:3306/xqf_sticky_wall?charset=utf8mb4` |
| `REDIS_URL` | `redis://127.0.0.1:6379`（有密码 `redis://:密码@127.0.0.1:6379`） |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | 各 32+ 字符随机串，换了要重新登录 |
| `APP_URL` / `ADMIN_URL` / `CORS_ORIGINS` | 站点域名，邮件链接和 OAuth 回调都拼它 |
| `GITHUB_CLIENT_ID/SECRET`、`MICROSOFT_CLIENT_ID/SECRET`、`MICROSOFT_TENANT` | 第三方登录，留空则登录页不显示对应按钮 |
| `HOST` | 裸机部署设 `127.0.0.1`（只让本机 nginx 访问）；容器里保持 `0.0.0.0` |
| `ADMIN_*` | 首次 `db seed` 建的管理员 |
| `SMTP_*` / `MAIL_FROM` | 不配就不发信，验证码/重置链接只打日志 |

> `deploy/env.production` 是线上实际用的 env（含真实密钥），已在 `.gitignore` 里，**不会进仓库**；
> 克隆下来只有 `.env.example`，照着填即可。

## 文档

- [MIGRATION.md](MIGRATION.md) —— 包结构、本地开发、Docker 部署、账号与密钥、踩坑清单
- [deploy/NATIVE.md](deploy/NATIVE.md) —— 不用 Docker 的完整部署（systemd / nginx / HTTPS / 备份 / 回滚）
- [sticky-wall/README.md](sticky-wall/README.md) —— 实现细节：权限模型、实时事件、增量落库、性能数据、动效、验收点

## 测试

```bash
cd sticky-wall
npm test -w server                 # 需要本机 MySQL + Redis
npm run bench:persist -w server    # 2000 张便签的落库基准
npm run typecheck -w server        # 服务端类型检查（web/admin 只跑 vite build，没有类型检查）
```

## 许可证

本项目采用 **AGPL-3.0-only**（GNU Affero General Public License v3.0），全文见 [LICENSE](LICENSE)。

你可以自由使用、修改、自托管；如果修改后通过网络向他人提供服务，需要按 AGPL 第 13 条向这些用户提供对应源码。公开仓库本身就是最常见的提供方式，线上站点建议保留一个指向仓库的「源码」入口。

需要闭源商用或豁免 AGPL 条款，请联系作者协商商业授权。
