# XQFStickyWall（留言墙）

多人实时协作的无限画布留言墙。米白纸底 + 手绘便签风，便签支持文字与 SVG 自由绘画。

> 项目名：**XQFStickyWall**；npm 根包 `xqf-sticky-wall`，workspace `@xqf/*`；MySQL 库 `xqf_sticky_wall` / 用户 `xqf`；compose 项目名 `xqf-sticky-wall`（容器和卷都是这个前缀）；服务器目录 `/opt/xqf-sticky-wall`。源码目录仍叫 `sticky-wall/`。

## 技术栈

- 前端：Vue 3 + TypeScript + Vite + Pinia + Vue Router（`web/` 前台，`admin/` 管理端，共用 `packages/ui-style` 设计令牌）
- 画布：SVG + 视口裁剪 + Quadtree 空间索引 + LOD（低缩放画成色块）
- 后端：Node.js + TypeScript + Express + Socket.IO + Yjs（**仅服务端**：用 `Y.Doc`/`Y.Map` 当内存文档容器 + 增量落库；客户端不接 CRDT，见下方「实时事件」）
- 数据库：MySQL 8.x + Prisma（`mysql` provider，InnoDB + utf8mb4）
- 缓存/在线状态：Redis
- 认证：JWT（access 15m + refresh 30d，refresh 落库可吊销）+ 邮箱密码 + GitHub/Microsoft OAuth
- 部署：Docker Compose（mysql:8.4 / redis:7 / server / web / admin / nginx）

## 目录结构

```
sticky-wall/
├── packages/shared       # 前后端共享类型 + 事件协议
├── packages/ui-style     # 草稿风设计令牌（:root 变量 + .card/.btn/.tag/.field）
├── server/               # Express + Socket.IO + Prisma + Yjs
│   ├── prisma/{schema.prisma, seed.ts}
│   └── src/{config,lib,middleware,modules/{auth,users,canvases,invites,reports,notes,admin,realtime}}
├── web/                  # 前台（无限画布 + 便签 + 协作光标）
├── admin/                # 管理端（仪表盘/用户/画布/举报/配置/审计）
├── docker-compose.yml
└── .env.example
```

## 本地开发

```bash
export PATH=/workspace/node22/node/bin:$PATH
cd sticky-wall
npm install

# 1) 起 MySQL 8.4 + Redis（沙箱里已常驻，或用 docker compose up mysql redis）

# 2) 数据库迁移 + 种子
cd server
cp .env.example ../.env.example  # 改成本地 DATABASE_URL
npx prisma generate
npx prisma migrate dev --name init   # 首次；之后用 npx prisma migrate dev
npx prisma db seed                   # 生成管理员 + 公共画布

# 3) 启动
npm run dev -w server     # http://127.0.0.1:3000
npm run dev -w web        # http://127.0.0.1:5173
npm run dev -w admin      # http://127.0.0.1:5174
```

## Docker 部署

```bash
cp .env.example .env   # 填好密钥
docker compose up -d --build
# web:80  admin:/admin/  api:80/api  ws:80/socket.io
```

> 重建了 server/web/admin 容器后要 `docker compose restart nginx`：nginx 会缓存 upstream 的容器 IP，不重启会 502。

### 线上部署形态（示例）

- 宿主机 80 端口被宝塔 nginx 占用，compose 的 nginx 映射为 **8088**：<http://YOUR_SERVER_IP:8088/>（管理端 `/admin/`），`.env` 里的 `APP_URL` / `CORS_ORIGINS` 同步为 `:8088`
- 目录 `/opt/xqf-sticky-wall`，`docker-compose.yml` 里 `name: xqf-sticky-wall` 固定了项目名，容器和卷都是 `xqf-sticky-wall-mysql-1` / `xqf-sticky-wall_mysql_data` 这种前缀；库是 `xqf_sticky_wall`、用户是 `xqf`
- 全新部署用 `.env` 里随机生成的密钥，**已存在则不要重新生成**，否则新密码连不上旧数据卷；另外 deploy.sh 自动生成的那份没有 `ADMIN_*` / `SMTP_*`，线上要把 `deploy/env.production` 先放到 `.env`
- 域名反代片段见 `deploy/wall.example.com.conf`；更新流程：上传源码包 → `/root/deploy.sh` 解包并 `build + up + restart nginx`；只改某端时用 `/root/build.sh admin` 这类按服务重建

## 管理员账号

`prisma db seed` 只建一个东西：`.env` 里 `ADMIN_USERNAME / ADMIN_EMAIL / ADMIN_PASSWORD / ADMIN_NAME` 指定的管理员，加上内置公共墙和两张欢迎便签。账号已存在（按 email 找）就完全不改，所以改过密码不会被 seed 覆盖。没配 `ADMIN_*` 时会落一个 `admin@localhost`（没有密码，登不进去，只能在服务端用 `scripts/set-admin.ts` 改）。

## 这面墙（墙信息面板）

- 画布内点顶栏「这面墙」打开侧栏：墙名、公开/私密标签、墙主；**在线人数 / 成员数 / 便签数**（在线数从顶栏挪到了这里）
- 成员列表：owner 可改别人角色（editor/viewer）、移除成员；自己被标「（我）」；非成员会单独显示「当前身份」块
- **谁可以看**（owner 专属，在「邀请」上方）：公开 / 私密两段胶囊切换。公开 = 出现在大厅「公共墙」列表、未登录也能看；私密 = 只有成员能进，墙地址对非成员打不开。改私密走二次确认，改公开即时生效并在面板里给一句提示
- **谁能写**（owner 专属，只在公开时出现）：只读（默认）/ 登录用户可写。只读 = 只有成员能贴；可写 = 任何登录用户都能贴便签、改字、画画，游客始终只读
- 可见性改动会广播 `membership:changed`（带 `reason: 'visibility'`）给房间所有人，客户端重新 `canvas:join`：改成私密后非成员入房被拒，**留在原页面给一句「这面墙已经改成私密了，你不在成员里」**（游客是「登录后再试」，登录用户是「回到我的墙」），不再直接甩去登录页
- 内置公共墙（`SystemSetting.public_canvas_id`）**禁止改成私密**，接口返回 400 `BUILTIN_PUBLIC_CANVAS`——否则 `/public` 会兜底挑到别的公开墙
- 大厅「公共墙」列表已经排除自己拥有/已加入的墙，不会和自己的「我的墙」「我加入的」重复；「我的墙」卡片上带公开/私密小徽标（只读，改还是要在面板里改）
- owner 专属：填对方**注册邮箱**发邀请（`POST /canvases/:id/invites`），落一条 pending 记录（`Invitation` 的 `email` + `role`）。**不管这个邮箱有没有注册都返回 201**，不泄露账号是否存在；重复邀请同一邮箱只更新角色，不堆行；邀请墙主自己会被静默忽略（同样返回 201）
- 被邀请人：在**大厅「我收到的邀请」**里看到卡片（墙名、墙主、角色、公开/私密），点「接受」才成为成员（`POST /invites/:id/accept`，`upsert` 角色），点「忽略」只是从列表里去掉（`POST /invites/:id/decline`）；接受时校验邮箱与当前账号一致（`INVITE_EMAIL_MISMATCH`）
- 墙主能在面板「邀请」下看到「等对方接受」列表（角色 / 邮箱 / 发出时间），可随时撤回（`DELETE /canvases/:id/invites/:inviteId`，直接把 `expiresAt` 设为现在）
- **邀请链接功能已彻底移除**：不再生成链接，旧的 `/invite/:token` 一律 410 `INVITE_DISABLED`，页面显示「邀请链接已经停用」
- 底部操作：普通成员「退出这面墙」（`POST /canvases/:id/leave`，owner 不能退出）；owner「解散这面墙」（软删画布，并通过 `canvas:dissolved` 广播让房间里所有人自动回到大厅）
- 成员权限改动**实时生效**：有人接受邀请、改角色、移除成员后，服务端会给该用户的连接推 `membership:changed`，前端立刻重新 `canvas:join` 拿新角色；被踢出私有墙会自动回到大厅
- 墙主保护：墙主不能被拉进成员表、不能改角色、不能被移除（`OWNER_ALREADY` / `CANNOT_CHANGE_OWNER` / `CANNOT_REMOVE_OWNER`）；邮箱不存在时返回 `USER_NOT_FOUND`
- 绘画撤销是「逐用户、按笔迹 id 精确删除」——A 撤销只会删自己刚画的某一笔，不会误删 B 的笔迹（后端 `removeStroke(canvasId, noteId, strokeId)`）。

## 便签编辑

- 点一下便签选中（虚线描边），操作条出现在便签正上方：按住拖动旋转、换颜色（6 个莫兰迪色板）、画画/文字切换、删除；点画布空白处取消选中
- 点击便签会自动把它提到最上层（zIndex = 当前最大值 + 1），不再有单独的置顶/置底按钮；操作条会反向旋转，便签转了多少都保持水平
- 每张便签顶部有一条作者栏：按作者 id 取色的首字头像 + 昵称（作者名随便签一起存在 Yjs 文档里，快照直接返回 `authorName`）
- 顶栏「最新便签」按钮：一键把镜头对准 zIndex 最大的那张便签（平滑移动 + 选中 + 闪一下高亮）
- 「贴一张」新建的便签会自动把镜头居中过去并选中，不会落在视野外；新建位置按当前视口左上角换算世界坐标，缩放/平移后也准确
- 颜色与层级都走 `note:update` 实时广播，多端一致；橡皮默认用便签当前底色。
- 手机/平板：双指捏合缩放画布（以两指中点为锚点），单指拖拽平移；触屏下顶栏隐藏 ± 缩放按钮，改为提示「双指缩放画布」
- **顶栏排版**：按「缩放 / 看（最新便签 + 协作指针）/ 墙与操作（这面墙 + 贴一张）」分成三组，组内间距 6px、组间 14px；所有控件统一 34px 高（之前图标按钮 35px、文字按钮 42px，一排高低不齐），**一律带文字**（不再有图标按钮和文字按钮混排）。缩放是**一个连体控件**（`− | 100% | +`，内部虚线分隔、百分比固定 54px 宽），不再是「两个小方块中间飘个数字」。窄窗口不再隐藏缩放（鼠标也用得上），只有 `pointer: coarse` 的触屏才换成双指提示。

## 性能与断线重连

- 只渲染可视区域：在 1280×900 视口下，2000 张便签**只渲染 30 张**；Quadtree 仅在便签集合变化时重建，平移/缩放只做查询（`treeDirty` 优化）。裁剪是「有帧在排队就复用」的单帧调度，相机动画期间新便签也能当帧出现。
- 实测（Playwright + Chromium，2000 张便签）：持续缩放时 **≈59.5 FPS**；缩到 LOD 档渲染 696 个色块，仍远小于 2000。
- 断线时顶部弹「连接断开，正在重连…」便签横幅；socket 自动重连后重新 `canvas:join` 拿快照，便签不丢。
- 协作指针：顶栏「协作指针」按钮可随时隐藏/显示（按下变黄底表示开着，记住到 localStorage）；远端指针按世界坐标缓动，再乘当前相机换算屏幕位置，平移/缩放画布时和便签完全同步，不会被 CSS transition 拖出「跟不上」的感觉；发送端 40ms 节流。
- 便签移动/编辑/删除为乐观更新，服务端 ack 失败会自动回滚到改动前的值。
- 成员角色在成员面板下拉直接改 editor/viewer；owner 角色受保护不可改（接口返回 400 `CANNOT_CHANGE_OWNER`）。

## 权限模型

- `OWNER`：管理成员/删除画布；**可以修改任何人的便签**（文字、位置、层级、绘画、删除）
- `EDITOR`：可以新建便签；**只能修改自己写的便签**，动别人的会被后端拒绝（`FORBIDDEN_NOT_AUTHOR`）
- `VIEWER`：只读（成员被显式设为 VIEWER 时）；选中别人的便签会显示「只读」标记
- 公开画布（`visibility = PUBLIC`）：**未登录游客恒为只读**；登录用户的默认权限看墙上的 `publicRole`——`VIEWER`（默认，只读）或 `EDITOR`（任何登录用户都能贴便签、改字、画画）。内置公共墙（`SystemSetting.public_canvas_id`）的 `publicRole` 是 `EDITOR`，保持「登录即可写」
- 公开墙可写在内部用同一个角色模型：非成员在公开墙上拿到的就是 `publicRole`，所以 REST 和 Socket 的写校验不需要额外分支；游客身份不落库（`guest-` 前缀），永远拿不到写权限
- 改 `visibility` 或 `publicRole` 会先按数据库重新校准房间里每个连接的角色（没权限的直接踢出房间、吊销角色），再向房间广播 `membership:changed`，房间里的人重新入房后立刻按新权限生效（放开写不用刷新页面）
- 成员表里的角色优先级最高（显式 VIEWER 即使在公共墙也只读）
- 后端在每个 REST 写接口和每个 Socket 写事件都做 `assertCanvasRole` 校验，不信任前端
- **Socket 写事件按画布隔离**：连接上维护「已 join 的画布 → 角色」映射，写事件的 `canvasId` 必须在这张表里，否则回 `NOT_JOINED`。角色**不再是 socket 全局状态**——之前只要用同一个连接加入任意一面自己能写的墙（比如自己建的墙就是 OWNER），就能拿那个角色去改写别人私密墙里的便签
- **收权由服务端执行**：踢人 / 改角色 / 改成私密 / 改 `publicRole` 后，服务端按数据库重算该用户每个连接的角色；没权限的立刻 `leave` 房间、删掉角色并 `release` Yjs 引用，再发 `membership:changed`。不再依赖客户端收到通知后「自觉」重新入房
- 便签 patch 走字段白名单（`x/y/width/height/rotation/zIndex/color/content/kind`），`strokes`/`authorId`/`id` 不接受；笔迹 `points` 有数量上限（否则塞一个坏 `strokes` 能让整面墙下次 join 直接 500）
- 回归测试：`npm test -w server`（`server/test/realtime-auth.test.ts`，8 个用例覆盖跨画布越权、踢人、改私密、降级、patch 白名单；需要本机 MySQL + Redis）

## 游客与公共墙

- 分享链接 `/public` 会自动解析内置公共墙（`SystemSetting.public_canvas_id`）并跳转到 `/canvas/:id`，不需要登录
- 未登录访客的 Socket 连接以游客身份加入（`guest-` 前缀，不落库），只能读，写操作一律 `FORBIDDEN_VIEWER`
- 墙内右上角有「登录」入口，登录后回到同一面墙，身份切换为真实账号（Socket 会带新 token 重连）。

## 实时事件

- 客户端 → 服务端：`canvas:join/leave`、`cursor:move`、`note:create/update/move/delete`、`note:stroke`、`note:stroke-undo`
- 服务端 → 客户端：`note:created/updated/moved/deleted`、`note:stroke`、`note:stroke-undo`、`presence:joined/left`、`cursor:moved`、`membership:changed`、`canvas:dissolved`

**没有** `yjs:update` / `yjs:awareness`：客户端不带 Yjs，也没有增量同步协议。服务端内存里的 `Y.Doc` 只是文档容器（`Y.Map` 存便签、`Y.Array` 存笔迹），所有写操作走上面这些事件，由服务端直接改内存再广播补丁。

冲突解决是服务端权威的 LWW：同一字段谁后到谁生效（按服务端收到的顺序），不做客户端 CRDT 合并；因此两个人在同一毫秒改同一张便签的同一条笔迹，可能只留下一条（会丢笔迹但不会串字）。断线重连靠 `canvas:join` 返回的快照 + 后续增量事件补齐。

## 落库策略（增量写）

- 每面墙的内存文档记两份集合：**脏便签**、**待删便签**。`createNote / patchNote / appendStroke / removeStroke / popStroke` 只往集合里记 id，500ms 去抖后只写这些 id，不再把整面墙重写一遍
- 笔迹按 id 增量对齐：Y 里的笔迹 id 就是 `NoteDrawingPath.id`（`ensureLoaded` 用库里的 id 建 Y；客户端新增的笔迹自带 `s_xxx` id，没带的服务端补一个并广播回去）。flush 时一次查出这批便签现有的笔迹 id 做差集——只 INSERT 新的、只 DELETE 消失的
- 同一面墙的 flush 串行排队（Promise 链）：两次改动挨得再近也不会并发写同一批行，也不会撞 MySQL 死锁（优化前实测会 `P2034 write conflict`）
- 写失败会把改动放回脏集合重试；连续失败 5 次才丢弃并打日志，避免对着一个永远失败的写入死循环
- 最后一个人离开（`release`）时先刷盘，再和库做一次全量对账（内存里没了的便签标软删），然后文档才从内存掉出去
- **退出前刷盘**：`server/src/shutdown.ts` 收到 SIGTERM / SIGINT 后先 `io.close()` 断连接（不再有新写入），再 `yjsStore.flushAll()` 把内存里的脏便签写掉，8 秒超时兜底，最后断 DB/Redis。`Dockerfile` 的 CMD 用 `exec node --import tsx src/main.ts`，让 node 成为 PID 1 才收得到信号；compose 里 `stop_grace_period: 25s` 给足时间。剩下的丢数据窗口只有 `kill -9` / 断电（最多丢最后 500ms）
  - 注意：Windows 上 `process.kill(pid, 'SIGTERM')` 是直接杀进程、不走 handler，本地只能用 Ctrl+C 验证
- 实测 `npm run bench:persist -w server`（2000 张便签 × 每张 3 条笔迹，改 1 张便签）：

  | | 优化前 | 优化后 |
  |---|---|---|
  | 一次 flush 耗时 | 15 857 ms | **9 ms** |
  | 被 UPDATE 的便签 | 2000 / 2000 | **1 / 2000** |
  | 被重写的笔迹行 | 6000 / 6000 | **0** |
  | 新画一笔的 flush | 15 958 ms、重写 6001 行 | **6 ms、只 INSERT 1 行** |
  | 连续两次 flush | 死锁 P2034 | 串行通过 |

## 在线状态（presence）

- Redis 两个 key：`canvas:{id}:users`（房间成员集合，`smembers` 拿人）+ `canvas:{id}:user:{uid}`（名字 / 颜色 / 光标哈希）
- 单人记录 TTL **90s**，靠 **socket 心跳**续期（Engine.IO 默认 25s 一次，`socket.conn.on('heartbeat')`）+ 光标 + 入房；集合 180s，房间空了自然过期
- 之前只在「加入 / 移动光标」时续期、TTL 30s：两个人开着墙静置 40 秒，成员集合过期，「在线人数」直接归零。现在连接还活着就一直在线；进程崩掉留下的脏记录最多 90 秒自己消失
- `presence.list()` 用一次 pipeline 取回所有哈希，并把已过期的 id 顺手从集合里剔掉（`presence.test.ts` 覆盖）
- 管理台「在线协作」直接数 socket 连接（`countOnlineUsers()`，不含游客），不再读 Redis 里那个只在正常断开时才收缩的累计集合——进程被杀/测试跑一半会留下幽灵，数字会长期虚高

## 交互与动效

- **异步按钮**统一用 `components/AsyncButton.vue`（`web/` 和 `admin/` 各一份，跟 `ConfirmDialog` 一样是有意的小重复）：

  ```vue
  <AsyncButton class="auth__submit" type="submit" :busy="busy" loading-text="正在进来…">进来</AsyncButton>
  ```

  提交中自动 `disabled` + `aria-busy` + 转圈 + 换文案，宽度不会跳（原来的 `{{ busy ? '…' : '进来' }}` 会让按钮缩一下）。`class` 会合并到根 `<button>`，`btn--accent` / `auth__submit` 照常写。
- **行内小按钮**（成员移除、封禁/升管理员、举报处理、撤回邀请）不换文案，用 `:class="{ 'is-busy': acting === id }"` + `<span class="spinner spinner--sm">`，同一行的按钮一起禁用，防止连点重复提交。
- 每个异步处理函数入口都有一句 `if (busy.value) return` 兜底——DOM 的 `disabled` 不是唯一防线（快速连点会排队）。
- 动效都在 `packages/ui-style/tokens.css`：`.spinner`、`.anim-rise` / `.anim-fade` / `.anim-pop` / `.anim-shake`，以及给列表用的 `.stagger`（按 `nth-child` 依次入场）。统一用 `animation-fill-mode: backwards`，**动画结束不覆盖元素自身的 `transform`**——卡片的手绘旋转和 hover 位移还得保留。
- 表格行只淡入、不位移：给 `tr` 加 `transform` 在部分浏览器里会打乱表格布局，所以 `admin/src/style.css` 里把 `tbody.stagger > tr` 的动画名换成了 `fadeIn`。
- 全局 `@media (prefers-reduced-motion: reduce)` 会把所有动效时长压到 0.01ms，系统开了「减少动态效果」就不会动。

### 画布动效（新增 / 删除 / 进墙）

三处都只动 `scale` / `opacity`（合成层属性），没有新依赖；系统开了「减少动态效果」时会被上面的全局规则一起静音。

- **新增便签「纸贴上墙」180ms**：`stores/canvas.ts` 的 `markCreated(id)` 打标记——自己贴的在 `createNote` 的 ack 里打、别人贴的在 `note:created` 广播里打，`StickyNote.vue` 的 `.note--in` 播 `noteIn`（`opacity 0→1`、`scale .86→1`），600ms 后自动摘标记。
  - **不能挂在组件 mount 上**：画布按可视区裁剪渲染，平移/缩放会让便签反复 mount/unmount，挂 mount 就是一拖画布满屏便签在弹。
  - 只写独立的 `scale` 属性、不写 `transform`——便签根元素的 `rotate` 是 inline 的 `transform`，动画里写 `transform` 会把它顶掉。
  - 刚贴的便签同时会被 `focusNote` 标成 flash，两个动画在 `.note--in.note--flash` 里并排写，否则 `animation` 简写会互相覆盖。
  - 缩到 LOD（`scale < 0.45`）渲染的是色块，不播动画；`join` / 重连是整体替换快照，也不会几百张一起弹（`resetNoteTransients()` 兜底清标记）。
- **删除「揉掉」140ms**：`deleteNote` 先 `removeWithAnim(id)`（标记 `deletingIds`，`.note--out` 播 `noteOut`），140ms 后定时器才真的把便签从 `notes` 里摘掉；服务端 ack 失败会 `cancelRemove()` 恢复原样并放回数组。**远端删除走同一套**（`note:deleted` → 同一个 `removeWithAnim`）：自己删有动画、别人删瞬间消失，会让人以为没删掉。
- **进墙遮罩**：`CanvasView.vue` 的 `joining` 从挂载起为 true，先盖一层纸色 `.cover`（「正在把这面墙摊开…」），等 `canvas:join` 的快照回来；保底盖 240ms，`nextTick()` 后遮罩 220ms 淡出，墙内容同时 `wallIn`（`opacity 0→1`、`scale 1.01→1`）淡入。进不去墙时遮罩下面已经是错误卡片。
  - 遮罩是 `.canvas-page` 的兄弟节点（单独 fixed 层），不跟着页面的 `scale` 一起缩放。
  - **不给画布/相机加过渡**：相机每帧都在改 `transform`，加 transition 会拖影；等待期间只盖遮罩，不预先动相机。
- **顺带修掉的老问题**：`InfiniteCanvas.vue` 的 `schedule()` 原来是「取消上一帧 + 重排」，而相机动画每帧都会调它，于是同一帧里刚排上的 `cull()` 又被取消——新建/远端推来的便签要等镜头动画（320ms）停下来才被裁进可视区，表现就是点「贴一张」像卡了一下才出现（入场动画也跟着晚 300ms 才播）。现在有帧在排队就直接复用（`if (raf) return`），新便签一帧内就出现、和镜头动画同时开始；每帧仍然最多算一次裁剪，性能不变。

## 验收点

1. 两个浏览器同开一个画布，拖动/编辑/绘画互相实时可见（服务端广播，同一字段按到达顺序 LWW）。
2. `VIEWER` 进入公共墙：拖拽/编辑/删除全部禁用，接口与 socket 双重 403。
3. 大量便签下平移缩放流畅（Quadtree 只渲染可视区 + 低缩放 LOD）。
4. 后台封禁用户后，其 refresh token 被吊销、下次请求/重连被拒。
5. MySQL 8.4 下 `migrate deploy` + `seed` + 全部查询通过，无 PostgreSQL 专有语法。
6. 一个连接只能写自己 `canvas:join` 过的墙（跨墙写返回 `NOT_JOINED`），踢人/改私密后立刻失效（`npm test -w server` 覆盖）。
7. 2000 张便签的墙里拖一下便签，落库只写这一行（`npm run bench:persist -w server`）。
8. 两个人开着同一面墙、都不动 1 分钟，「在线人数」仍然是 2（心跳续期）。
9. 登录 / 注册 / 邀请 / 保存配置这类按钮点下去立刻禁用并转圈，连点不会发两次请求。
10. 两个端同开一面墙：A 贴一张、删一张，B 看到的是同一套入场/退场（180ms / 140ms）；点「贴一张」新便签一帧内就出现（不再等镜头动画）；画布缩到 45% 以下再反复平移，不会满屏便签在弹；进墙先看到「正在把这面墙摊开…」，快照到了才淡出。
11. 注册先发 6 位验证码、验证通过才建号：验证前 `User` 表里没有记录，`PendingRegistration` 里只有 ticket 的 sha256；填对码后建号并直接登录，账号创建即已验证（`npm test -w server` 覆盖）。

## 设置页与邮件

- `/settings`（大厅右上「设置」进）：改昵称/简介（`PATCH /users/me`）、改密码（`POST /users/me/password`，校验旧密码，改完吊销其它设备的 refresh token、保留当前这台）、第三方账号绑定、退出登录；邮箱显示为已验证（注册完成时就已经验过）
- 昵称改了只影响之后贴的便签，历史便签上的署名是快照，不会跟着变
- **注册流程先验邮箱、后建号**：`POST /auth/register`（`{ email, password, name }`）只写一条 `PendingRegistration` 并发送 6 位验证码，返回一次性 `ticket`（浏览器存 sessionStorage，库里只存 sha256）；`POST /auth/register/verify`（`{ ticket, code }`）验证码通过后才创建 `User`（`emailVerifiedAt` 直接有值）并返回登录凭证；`POST /auth/register/resend`（`{ ticket }`）重发。验证码 10 分钟有效、一次性、同邮箱 60 秒冷却、输错 5 次作废（重发可恢复）；pending 里密码只存 bcrypt 哈希
- 账号一创建就是已验证状态，所以建墙 / 贴便签 / 邀请这些写接口不再需要「未验证邮箱」的拦截，代码里也没有这个分支
- **SMTP（resend）**：`server/src/lib/mail.ts` 用 nodemailer 连 `smtp.resend.com:465`（SSL），发件人 `XQFStickyWall <no-reply@example.com>`（换成你在 resend 里验证过的域名）。没配 `SMTP_HOST/USER/PASS` 时不会发信，只在日志里打验证码 / 重置链接（本地联调就是这么用的）
- 用到邮件的三处：注册时的**邮箱验证码**（`/verify`）、**找回密码**（`/reset?token=`，链接 24 小时有效、一次性）、**收到邀请**（有人填你邮箱发邀请时）
- 忘记密码在登录页「忘记密码？」：填邮箱点一下，无论账号存不存在都回同样的提示（不泄露账号是否存在）
- 环境变量见 `.env.example` 的 `SMTP_*` / `MAIL_FROM*`；`MAIL_FROM` 必须是 resend 里验证过的发信域名

## 第三方登录（GitHub / Microsoft）

- 接口：`GET /api/auth/providers`（前端据此显示按钮）、`GET /api/auth/github|microsoft`（302 授权）、`GET /api/auth/{provider}/callback`、`POST /api/auth/oauth/exchange`（一次性 code 换 token）；绑定相关 `GET /api/auth/oauth/bindings`、`POST /api/auth/oauth/bind/start`、`DELETE /api/auth/oauth/bindings/:provider`
- `server/src/modules/auth/oauth.ts` 里每个 provider 声明端点、scope 和资料映射；GitHub 走 `/user` + `/user/emails`（取 primary + verified），Microsoft 走 Graph `/me`（`mail` → `userPrincipalName`）
- 授权码 + PKCE(S256)；state 存 Redis `oauth:state:*`（10 分钟、`GETDEL` 一次性）并同时种 HttpOnly Cookie `xqf_oauth_state`，回调两边比对；回调换完 token 后只给前端一个 `oauth:code:*`（60 秒、一次性），JWT 不经过 URL
- 登录：已绑定 → 直接登录；没绑定但邮箱命中已有账号 → 合并（要求 provider 邮箱已验证，防预占）；都没命中 → 建号（邮箱标记已验证）
- 绑定：`state` 里带当前用户 id，回调把 `(provider, providerAccountId)` 写进 `OAuthAccount`；同一平台只允许绑一个号；没有密码时不允许解绑最后一个绑定（`LAST_LOGIN_METHOD`）
- 配置：`GITHUB_CLIENT_ID/SECRET`、`MICROSOFT_CLIENT_ID/SECRET`、`MICROSOFT_TENANT`（默认 `common`），回调地址 `APP_URL/api/auth/{provider}/callback`；申请地址 [GitHub OAuth Apps](https://github.com/settings/developers) / [Microsoft 应用注册](https://go.microsoft.com/fwlink/?linkid=2083908)，详见根 README
