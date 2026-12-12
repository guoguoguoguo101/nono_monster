# 轻量后端实现说明

Agent API / CLI 第一版已实现，详见 [使用说明](./docs/AGENT_CLI.md)。新增 `api_tokens` 表和各房间的 `agent_changes` 原子提交日志；新建 Agent 画布默认私有，Cookie API、文件和 WebSocket 同步校验画布权限。下文原有团队协作说明对应旧画布与网页创建的团队画布。

本文件记录业务与同步服务实现。已新增腾讯云私有 COS 直传、签名下载与云端图片处理；生产存储、迁移与回退边界以 [COS_STORAGE.md](./docs/COS_STORAGE.md) 为准。SQLite 与画布协作仍为单实例。

## 进程与存储

`server/index.js` 启动一个 Node.js HTTP 服务。Express 提供静态前端、JSON API 和流式文件上传；同一 HTTP server 接入 WebSocket 画布同步；SSE 向在线页面通知业务数据有更新。

SQLite 使用 Node 24 自带的 `node:sqlite`，无需原生数据库扩展或数据库容器。`server/db.js` 初始化业务库，包含 `users`、`sessions`、`settings`、`records`。`records` 按集合和 ID 保存项目、素材元数据、评论和聊天 JSON；每个操作只修改目标记录，不让浏览器整库覆盖。

每个画布独占 `data/rooms/<canvasId>.sqlite`，通过 `SQLiteSyncStorage` 和 `NodeSqliteWrapper` 持久化 tldraw 记录。每次同步提交在 SQLite 事务中落盘；不是用定时整张快照覆盖。一个进程内每个画布只有一个 `TLSocketRoom`，无人连接约一分钟后关闭房间与数据库句柄。当前仅支持**单实例运行**，不要将多个容器指向同一个数据卷或增加 replicas。

文件经 Multer 临时目录流式写盘，完成校验后移动到 `data/uploads/<assetId>`，不把整个上传读进 Node 内存。默认单文件 100 MiB；缩略图 2 MiB。下载支持底层 `sendFile` 的 Range / HEAD；所有下载和预览均要求登录。非白名单类型以附件形式下载，设置 `nosniff` 和 sandbox CSP，路径由服务端 ID 决定。

## 账号与团队权限

- `GET /api/auth`：返回是否需要初始化、当前是否登录。
- `POST /api/setup`：首次创建管理员；完成后关闭初始化入口。并发初始化在数据库事务内复查。
- `POST /api/login`：账号和密码登录。
- `POST /api/register`：账号、密码、昵称和有效邀请码注册。
- `POST /api/logout`：撤销当前会话，并关闭该会话的 SSE / WebSocket。
- `GET /api/invite`：管理员读取随机邀请码。

密码使用异步 scrypt 加随机盐，数据库不存明文。会话使用随机令牌，数据库只保存其 SHA-256 摘要，Cookie 为 HttpOnly / SameSite=Strict，七天过期。`COOKIE_SECURE=true` 时加 Secure。登录相关接口按来源 IP 限制尝试次数；浏览器写请求和 WebSocket 升级校验 Origin。

这是一个团队共用空间，所有成员可编辑全部画布、素材标签与项目属性、参与评论和聊天。成员只能修改自己资料，管理员可修改其他成员资料、移除普通成员、重置邀请码。删除消息 / 评论 / 素材、永久删除项目要求作者或管理员。删除成员立即撤销其会话并关闭连接，历史署名会显示“已移除成员”。职责字段只是显示文本，与管理员权限无关。

## 业务接口

- `GET /api/health`：公开存活检查。
- `GET /api/state`：当前账号可见的业务状态，不含密码、会话或邀请码。
- `GET /api/events`：登录后的 SSE 更新通知；客户端随后获取最新状态。
- `POST /api/actions`：字段 `{ action, ...args }`，操作名与字段均按白名单校验，单次数据库事务后返回 `{ result, state }`。
- `POST /api/files`：multipart，`file` 与 `name/type/source/canvasId/w/h`，返回 `{ asset, state }`。
- `GET /api/files/:id`：登录后预览；加 `?download=1` 下载。
- `POST /api/canvases/:id/thumbnail`：multipart JPEG 缩略图。
- `GET /api/canvases/:id/thumbnail`：获取缩略图。
- `WS /sync/:canvasId`：tldraw 协议；使用同源登录 Cookie，客户端库自动附加 `sessionId`。

支持的 action：

```text
createCanvas {title?, desc?}
updateCanvas {id, patch:{title?, desc?, starred?}}
trashCanvas / restoreCanvas / deleteCanvas {id}
updateAsset {id, patch:{name?, tags?, starred?, canvasId?}}
setAssetsProject {ids, canvasId}
removeAssets {ids}
addPin {canvasId, x, y}
updatePin {id, patch:{resolved?}}
deletePin {id}
replyPin {id, text}
sendMessage {channelId, text, attach?}
deleteMessage {id}
toggleReaction {id, emoji}
updateMember {id, patch:{name?, role?, color?}}
removeMember {id}
rotateInvite {}
```

评论的线程回复直接与评论一起保存；每次操作重新读取最新记录并在事务内修改。消息附件校验素材存在。被画布图形或消息引用的素材不能删除；永久删除项目会清理对应画布库、缩略图、评论和项目消息，素材保留在库中供其他项目使用。移入回收站会断开该画布连接并拒绝继续写入，恢复后可继续编辑。

素材的 `canvasId` 为所属项目（单一归属），`null` 表示未分配。此归属用于素材库分类，与画布实际引用独立，不会因重新归类而移动文件或删除图形。素材库在指定项目下上传、画布上传和项目讨论附件会自动记录项目。单个修改或批量归类必须指向有效且未回收的项目；批量操作在一笔事务内完成，任一素材无效则整体回滚。回收站项目仍可用于筛选已有素材，永久删除项目后素材归入“未分配项目”。项目名称按 ID 动态显示，改名无需重写素材标签。

## 前端接入

`src/lib/store.js` 统一维护服务端状态。写操作按浏览器队列发送，服务器返回确认后更新页面；revision 防止旧请求覆盖新状态。SSE 只传更新版本，客户端短暂合并通知后获取业务状态。登录失效退回登录页。

`src/lib/files.js` 负责上传、受保护的文件地址和下载；画布资源保存稳定的 `asset:lotus/<id>`，解析后使用 `/api/files/:id`，不把 Cookie 或临时签名写进画布。旧版 `lotus-file:` 协议不被 tldraw 5.7 的图片校验接受，当前版已替换为受支持的 `asset:` 协议。

`CanvasPage.jsx` 使用 `useSync`；默认图形和自定义文件卡片 schema 同时注册。`shared/file-card.js` 为两端共用的校验定义。缩略图低频生成并限制输出尺寸，避免每笔绘制都触发图片导出。

## 持久化与验证

业务库与画布库均用 WAL。SIGTERM / SIGINT 时关闭连接和数据库。完整备份边界为整个数据目录，简单可靠的首版操作是停服务后复制目录；计划任务、远端备份、磁盘容量告警及云端 HTTPS 后续配置。

`server/test/integration.test.js` 在临时目录启动真实 HTTP / WebSocket 服务，验证双账号业务数据、SSE、双客户端并发独立字段更新、重启恢复、安全下载、上传限制、权限与会话撤销。`e2e/collaboration.spec.js` 在两个隔离 Chrome 上下文中验证真实前端流程。测试不会使用正式 `data/` 目录。
