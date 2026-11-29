# XQFStickyWall · 留言墙（2026-11-29 导出）

先看 **MIGRATION.md**，里面有包结构、本地开发、部署、账号和踩坑清单。

- 源码：`sticky-wall/`
- 线上配置：`deploy/env.production`（含密钥）、`deploy/deploy.sh`、`deploy/wall.xfcode.top.conf`（Docker Compose 部署）
- **不用 Docker 的部署**：`deploy/NATIVE.md` + `deploy/native/`（systemd unit、nginx 站点配置、更新脚本）

技术栈：Vue 3 + Vite + Pinia（前台/管理台）· Express + Socket.IO + Yjs（服务端权威）· Prisma + MySQL 8 · Redis · Docker Compose。

## 命名约定

| 用途 | 名字 |
|---|---|
| 项目 / 品牌（界面、邮件、标题） | **XQFStickyWall** |
| npm 根包 / compose 项目 / 容器前缀 | `xqf-sticky-wall` |
| npm workspace 作用域 | `@xqf/*`（web / admin / server / shared / ui-style） |
| MySQL 库 / 用户 | `xqf_sticky_wall` / `xqf` |
| 服务器部署目录 | `/opt/xqf-sticky-wall` |
| 源码目录（打包时的顶层目录） | `sticky-wall/` |

全新项目：没有旧名字的兼容代码，也没有历史数据迁移，空库 `migrate deploy + db seed` 就能起来。
