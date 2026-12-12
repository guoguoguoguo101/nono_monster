# Nono Monster · 团队创意画布

已新增第一版 Agent API 与 CLI：注册自动生成个人 Token，在「成员」页管理；支持私有画布、viewer/editor 授权、素材上传、项目同步/拉取、元素批量修改、提交历史及有条件撤销。完整用法见 [Agent / CLI 使用说明](./docs/AGENT_CLI.md)。运行 `npm run pack:cli` 生成可从网站下载安装的 CLI 包。

React + Vite + tldraw 前端，Node.js + SQLite 后端。业务与画布同步仍是单实例服务；生产可配置腾讯云私有 COS，让网页与新 CLI 直传文件、由 COS 提供下载和图片预览。未配置 COS 时继续使用本地磁盘。配置与迁移见 [COS 存储说明](./docs/COS_STORAGE.md)。

## 本地运行

使用 **Node.js 24.14 或更新的 24.x**。

```sh
npm ci
npm run build
npm start
```

打开 http://localhost:8787 。第一次访问创建管理员账号；随后在「成员」页面复制邀请链接，让队友用自己的账号注册。没有默认账号或固定邀请码。

开发时开两个终端：

```sh
npm run dev:server
```

```sh
npm run dev
```

访问 Vite 显示的地址（通常为 http://localhost:5173）。Vite 将 `/api` 和 `/sync` 代理到本地 8787 端口。生产模式由同一个 Node 服务提供前端、接口和 WebSocket。

## 已接通的功能

- 账号登录、邀请注册、退出登录、成员资料和管理员移除成员。
- 项目新建、编辑、收藏、回收站、恢复与永久删除。
- tldraw 多人实时画布、协作者光标与文件卡片；画布记录通过 SQLite 事务持续保存。
- 素材上传、预览、下载、改名、标签、收藏；支持按所属项目筛选、单独或批量调整归属，上传文件流式写入磁盘。
- 评论钉、回复、解决状态；团队消息、项目消息、附件和表情回应。
- 服务端缩略图；评论、消息和项目列表通过 SSE 通知刷新。

网页创建的项目和已有旧项目继续作为团队共享画布；API/CLI 新建画布默认私有，所有者可授予指定成员只读或编辑权限，管理员可管理所有画布。Token 还可限定操作类型和画布范围。浏览器数据、文件访问和 WebSocket 使用同一套画布权限；这仍是单个团队应用，不是独立组织租户系统。成员只能修改自己的资料，管理员可管理其他成员。

## 数据位置

默认目录为项目下的 `data/`（已加入 Git / Docker 构建忽略）：

```text
data/
  lotus.sqlite         账号、会话、项目、素材元数据、评论、消息
  rooms/*.sqlite       每块画布的同步记录
  uploads/*            本地模式文件及迁移时保留的历史原件
  thumbnails/*         画布 JPEG 缩略图
  tmp/                 上传临时文件
```

SQLite 采用 WAL，运行时同目录会出现 `-wal`、`-shm` 文件。备份应在服务停止后复制整个数据目录；不要仅复制正在使用的某一个 `.sqlite` 文件。后续可再配置在线备份和云端运维。

**旧版浏览器中的 localStorage / IndexedDB 数据没有删除，也不会自动导入服务器。** 当前版打开后显示服务端数据；已有本地素材和画布如需保留，应单独处理迁移。旧版 JSON 导出不包含画布和文件，不能作为完整备份。

## Docker 准备

已提供 `Dockerfile` 和 `compose.yaml`，只运行一个应用容器，数据放持久化卷 `lotus-data`。默认限制 1 CPU、512 MiB 内存，这属于运行上限，不是压测结果。

```sh
docker compose up -d --build
```

默认仅绑定本机 http://127.0.0.1:8080 。云机器的域名、HTTPS、反向代理、安全组与备份任务尚未配置，按计划后续处理。不要使用 `docker compose down -v` 清理应用，`-v` 会删除数据卷。

配置项见 `.env.example`。Node 服务读取系统环境变量；Compose 会读取项目的 `.env` 插值。

- `DATA_DIR`：本地运行的数据目录；容器固定使用 `/app/data`。
- `PORT`、`HOST`：Node 服务监听地址，默认 `8787`、`0.0.0.0`。
- `MAX_UPLOAD_MB`：单文件大小上限，默认 100 MiB。
- `MAX_USER_STORAGE_MB`：Agent 上传使用的用户存储配额，默认 1024 MiB。
- `ALLOW_PUBLIC_REGISTRATION`：默认 `false`，注册需要邀请码；显式开启后允许自行注册。
- `TLDRAW_LOCAL_MODE`：默认 `true`，开发启动或构建前自动应用项目自有的本地运行补丁。设为 `false` 并重新构建可恢复 tldraw 原始判断；构建脚本只支持当前锁定的 `5.7.0`，升级依赖时需要重新审查。
- `TLDRAW_LICENSE_KEY`：可选的 SDK 公共授权 Key；服务启动时读取，通过公开配置传给画布，变更后重启服务即可生效。
- `COOKIE_SECURE=true`：通过 HTTPS 使用时启用。
- `BIND_ADDRESS`、`LOTUS_PORT`：Compose 对外绑定，默认 `127.0.0.1:8080`。
- `APP_ORIGIN`：仅在反向代理未保留 Host 时显式指定允许的前端 Origin；正常同源部署不需要。

## 验证

```sh
npm test
npm run build
npm run test:e2e
```

接口测试覆盖鉴权、成员权限、项目、评论、聊天、上传限制、安全下载、SSE、双 WebSocket 并发编辑、服务重启恢复和会话撤销。浏览器测试使用本机 Chrome，创建两个隔离账号验证注册、画布同步、评论、聊天和文件上传下载；没有 Chrome 时先安装或调整 `playwright.config.js` 的 channel。

独立容器验证使用项目名 `nono-local-verify` 和端口 `18080`，不会挂载开发环境的 `data/`。以下为 PowerShell 命令：

```powershell
$env:LOTUS_PORT = '18080'
docker compose -p nono-local-verify up -d --build --wait
node scripts/container-smoke.js seed
docker compose -p nono-local-verify up -d --no-build --force-recreate --wait
node scripts/container-smoke.js verify
docker compose -p nono-local-verify stop
```

`seed` 只允许对尚未初始化的独立验证卷执行，已有数据时会拒绝覆盖；后续复查直接使用 `verify`。脚本只连接本机回环地址，在 `.test-data/container-smoke.json` 中保存测试会话，已排除出 Git 和镜像。验证覆盖真实容器的上传、项目标签、评论、消息、缩略图、双客户端同步、CLI/文档下载，以及容器替换后的会话与数据恢复；这不是并发容量或大文件压力测试。

## 开发入口与边界

后端结构、接口与权限见 [BACKEND_PLAN.md](./BACKEND_PLAN.md)，该文件现记录实际实现。前后端 tldraw 固定为相同版本 `5.7.0`，升级需要一起验证；自定义文件卡片校验共享于 `shared/file-card.js`。

`npm run dev` 和 `npm run build` 会先运行 `scripts/patch-tldraw.js`，对安装的 ESM / CJS 包应用可追踪的本地运行补丁；原始许可文件和提示保留。该补丁仅改变技术行为，不授予或替代 tldraw 的生产使用许可。恢复原版方式：设置 `TLDRAW_LOCAL_MODE=false` 后重新构建（Docker 同样需要重新构建镜像）。

`npm run build` 现在同时执行 `npm run pack:cli`，生成 `downloads/nonomonster-cli.tgz`。Docker 构建也会生成并携带该安装包以及 `docs/AGENT_CLI.md`，对应的下载和说明链接由应用提供；没有依赖全局安装的开发工具。

画布断网期间的改动暂留当前页面内存，重连后继续同步；未连接时请勿刷新或关闭页面。当前不提供离线持久化、自动迁移旧浏览器数据、找回密码邮件、跨项目权限隔离或大规模历史消息分页。商用授权按 tldraw 当前许可另行处理，代码未移除其许可提示。
