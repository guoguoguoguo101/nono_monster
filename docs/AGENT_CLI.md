# Nonomonster Agent / CLI 使用说明（第一版）

你可以让自己的 AI Agent 创建画布、上传设计资料、读取画布、移动或删除元素。CLI 和 HTTP API 使用同一套账号权限。

## 安装与登录

需要 Node.js 24.14 或更新版本。网站「成员」页提供个人 Token、CLI 安装地址和本说明。注册地址仍受站点是否开启公开注册的配置控制；默认使用管理员邀请注册。

在自己的电脑安装（将服务地址替换为实际部署地址）：

```sh
npm install -g https://nonomonster.cloud/downloads/nonomonster-cli.tgz
nonomonster auth login --server https://nonomonster.cloud
nonomonster auth whoami --json
```

`auth login` 会提示粘贴 Token，输入不回显。注册成功时自动生成一枚专属 Token，原文只显示本次；关掉后可以在「成员」页撤销或创建新的 Token。默认有效期 90 天，可选择 1–365 天。Token 列表只显示名称、前缀和使用时间。

自动化环境可设置 `NONOMONSTER_SERVER` 与 `NONOMONSTER_TOKEN`，或通过 `--token-stdin` 传入 Token。不要将 Token 写进作品清单、Git、截图、Agent 对话或命令参数。CLI 拒绝远程 HTTP，只有 localhost 可用 HTTP 调试。

PowerShell：

```powershell
$env:NONOMONSTER_SERVER = 'https://nonomonster.cloud'
# 通过本地安全环境配置提供 NONOMONSTER_TOKEN，或者先运行 auth login。
nonomonster canvas list --json
```

CLI 本地配置默认保存在 `~/.config/nonomonster/config.json`。macOS/Linux 文件权限 600；Windows 使用当前用户专属 ACL。`NONOMONSTER_CONFIG` 或 `--config` 可指定其他位置。`auth logout` 仅清理本地配置；使 Token 立即失效需要在网站撤销。

## 交给 AI 的操作约定

1. 先 `auth whoami`、查找目标画布，确认用户指定的画布 ID。
2. 修改前读取 `canvas inspect`，使用真实元素 ID，不能猜测 ID。
3. 只读取用户指定目录及作品清单明确列出的文件。默认不递归打包整个工程，不运行工程中的安装或构建脚本。
4. 使用 `--json` 读取结果。删除元素用 `removeShape`；删除素材文件是另一个操作。
5. 遇到 `VERSION_CONFLICT` 重新拉取并比较修改，不应直接覆盖或自动清空画布。
6. 网络超时后可以查询提交历史；有明确幂等键的同一请求可以重试，不能把修改内容不同的请求复用同一键。
7. 返回实际 `canvasUrl`、`changeId` 和结果摘要给用户。不要输出 Token。

## 创建、查找、更新和拉取画布

```sh
nonomonster canvas create --title "桌面呼吸灯" --desc "概念图与方案整理" --json
nonomonster canvas list --q "呼吸灯" --json
nonomonster canvas get CANVAS_ID --json
nonomonster canvas update CANVAS_ID --title "呼吸灯 V2" --json
nonomonster canvas inspect CANVAS_ID --json
nonomonster canvas pull CANVAS_ID --out ./scene.json --json
```

API/CLI 新画布默认私有，所有者和管理员可访问；可通过 `--visibility team` 创建团队共享画布。旧版已有的团队画布保持共享。网页的新建项目也继续沿用团队协作方式。

`canvas inspect` 返回 `clock`、`elements` 和原始记录。每个元素包含 ID、类型、位置、大小、素材 ID、分区关系与集成标识。`canvas pull` 导出场景 JSON，不包含文件内容；下载完整项目使用后面的 `project pull`。

## 从本地设计资料同步到画布

```sh
nonomonster project init ./my-idea --title "呼吸灯概念" --json
nonomonster project validate ./my-idea/nono.project.json --json
nonomonster project plan ./my-idea/nono.project.json --canvas CANVAS_ID --json
nonomonster project push ./my-idea/nono.project.json --canvas CANVAS_ID --json
```

清单最小示例：

```json
{
  "schemaVersion": 1,
  "project": { "key": "breathing-lamp", "title": "呼吸灯" },
  "sections": [{ "key": "concepts", "title": "概念方案" }],
  "items": [
    { "key": "brief", "kind": "note", "sectionKey": "concepts", "title": "设计说明", "body": "先评审概念方向。" },
    { "key": "front", "kind": "image", "sectionKey": "concepts", "title": "正面概念图", "path": "./assets/front.png" },
    { "key": "plan", "kind": "document", "sectionKey": "concepts", "title": "方案文档", "path": "./assets/plan.pdf" }
  ],
  "layout": { "mode": "sections", "preserveExistingPositions": true }
}
```

`project.key` 和 `items[].key` 是稳定标识，文件改名或更新后保持不变。`path` 相对清单位置解析。默认只允许清单所在目录及子目录中的真实文件；使用外部资料时需要显式 `--root` 指定用户授权的共同父目录，符号链接也按真实路径检查。

`plan` 不上传文件、不修改画布。存在尚未上传的文件时，它返回估计变化及 `uploadsRequired`，并标记 `exact:false`；文件已存在时，调用服务端精确 dry-run。`push` 会重新校验，上传缺失素材并提交画布变更。

重复 push 不会重复创建条目。更新图片默认保留位置和尺寸，更新说明保留网页上的文字样式。网页和本地同时修改同一内容时返回冲突；先拉取、合并再提交。清单移除某项默认不会删除远端元素，请使用显式删除操作。

仓库中的呼吸灯示例引用了工作区兄弟目录的已有文件，因此在仓库目录执行时要显式授权工作区根：

```sh
nonomonster project push ./examples/breathing-lamp/nono.project.json --root .. --canvas CANVAS_ID --json
```

该命令只上传清单中的四张图和两份文档，另创建一段说明，不会上传其他 Agent 会话、密钥或探针记录。

## 拉取完整设计项目

```sh
nonomonster project pull --canvas CANVAS_ID --project breathing-lamp --out ./downloaded-lamp --json
```

会下载该项目的素材并生成新的 `nono.project.json`，可在另一台电脑继续修改与同步。输出目录非空时默认拒绝覆盖，确认需要覆盖可用 `--force`。

它导出的是项目导入器托管的 note/image/document 条目。网页中新画的任意图形仍包含在 `canvas pull` 场景中，不能自动反向还原成该项目的本地源工程。

## 精确修改画布元素

先 inspect，拿到真实 `clock` 和 `shapeId`，创建 `changes.json`：

```json
{
  "baseClock": 42,
  "operations": [
    { "op": "moveShape", "shapeId": "shape:REAL_ID", "x": 120, "y": 80 },
    { "op": "updateText", "shapeId": "shape:REAL_TEXT_ID", "text": "优先继续纯灯光方向。" }
  ]
}
```

```sh
nonomonster canvas apply CANVAS_ID --file ./changes.json --idempotency-key unique-request-key --json
```

支持操作：

- `insertImage`：`assetId`、可选 `x/y/title`。
- `insertDocument`：`assetId`、可选 `x/y/title`。
- `insertNote`：`text`、可选 `x/y`。
- `replaceImage`：`shapeId`、新的 `assetId`，保留元素位置与尺寸。
- `updateText`：`shapeId`、`text`。
- `moveShape`：`shapeId`、`x/y`，坐标相对于父分区/页面。
- `resizeShape`：`shapeId`、`width/height`；文字仅调整 width。
- `updateStyle`：`shapeId`、`style`；支持 opacity、rotation，以及文字 color/size/font/textAlign。
- `removeShape`：`shapeId`；有子元素时必须明确传 `cascade:true`。

一批最多 200 个操作，全部校验通过后原子提交。锁定元素拒绝 Agent 修改。删除图片元素不会删除文件；素材仍被其他元素或消息引用时不能删除文件。

省略 `baseClock` 时 CLI 在提交前读取一次当前版本。涉及已有编辑决策时，推荐保留你读取时的 clock；不应靠省略它绕过冲突。

## 素材、历史、回收站与权限

```sh
nonomonster asset upload ./assets/front.png --canvas CANVAS_ID --json
nonomonster asset list --canvas CANVAS_ID --json
nonomonster asset download ASSET_ID --out ./front.png --json
nonomonster asset delete ASSET_ID --json
nonomonster asset list --trash --json
nonomonster asset restore ASSET_ID --json
nonomonster asset purge ASSET_ID --json
nonomonster asset update ASSET_ID --projects PROJECT_A,PROJECT_B --tags 概念,方案 --json
nonomonster history list --canvas CANVAS_ID --json
nonomonster history get CHANGE_ID --canvas CANVAS_ID --json
nonomonster history revert CHANGE_ID --canvas CANVAS_ID --json
nonomonster canvas trash CANVAS_ID --json
nonomonster canvas restore CANVAS_ID --json
nonomonster canvas delete CANVAS_ID --json
nonomonster canvas members CANVAS_ID --json
nonomonster canvas share CANVAS_ID USER_ID --role viewer --json
nonomonster canvas share CANVAS_ID USER_ID --role editor --json
nonomonster canvas unshare CANVAS_ID USER_ID --json
```

`asset delete` 先移入回收站，即使有画布/聊天引用也允许；原文件保留，画布显示回收站占位。`asset restore` 恢复素材及其画布显示。`asset purge` 仅对回收站素材执行不可恢复的永久删除：清理原文件/衍生图、全部画布对应元素与涉及这些素材的 Agent 历史，防止撤销复活。请仅在用户明确要求永久删除时使用 purge。

撤销普通提交仍会检查其涉及的元素是否又被修改；有后续改动时拒绝覆盖。历史仅记录 Agent API 的批次，不等于网站所有绘图动作的完整版本库。

所有者可授予已注册用户 viewer 或 editor；管理员可管理站内画布。Token 的 scope 与限定画布范围会进一步收窄账号权限，不能用 Token 获得账号原本没有的权限。成员管理、Token 创建与撤销使用网站登录会话，不接受上传 Token 代为管理。

私有素材上传时应绑定目标画布。上传者或管理员可通过 `asset update --projects` 显式关联多个有编辑权限的项目，这些项目的授权成员可读取素材。变更会替换整个项目标签列表，应保留仍需关联的项目。限定画布范围的 Token 读取须命中其范围，变更/移入回收站/恢复/永久删除须覆盖素材所有关联及实际使用的画布，不能借多项目关联越过授权。项目归属使用 `projectIds`，旧 `canvasId` 数据仍兼容。

## HTTP API 概览

统一使用 `Authorization: Bearer TOKEN`。变更请求用 `Content-Type: application/json`。读取和写入均校验有效 Token、账号、scope 与画布权限。

- `GET /api/v1/capabilities`、`GET /api/v1/me`。
- `GET/POST /api/v1/canvases`、`GET/PATCH/DELETE /api/v1/canvases/:id`。
- `POST /api/v1/canvases/:id/trash`、`POST /api/v1/canvases/:id/restore`。
- `GET /api/v1/canvases/:id/scene?projectKey=...`。
- `POST /api/v1/canvases/:id/imports`：`manifest`（不含本地 path）、`assets`（itemKey 到 assetId）、`baseClock`、可选 `dryRun`。
- `POST /api/v1/canvases/:id/changes`：`operations`、`baseClock`、可选 `dryRun`。
- `GET /api/v1/canvases/:id/changes`、`GET /api/v1/canvases/:id/changes/:changeId`。
- `POST /api/v1/canvases/:id/changes/:changeId/revert`：`baseClock`。
- `GET /api/v1/canvases/:id/members`、`PUT/DELETE /api/v1/canvases/:id/members/:userId`。
- `GET/POST /api/v1/assets`；上传使用 multipart 字段 `file`、`canvasId`、可选 `sha256`、`name`（UTF-8 文件名）。
- 开启 COS 时，`GET /api/v1/capabilities` 返回 `storageMode: "cos"`。新 CLI 通过 `POST /api/v1/uploads` 登记 `name/type/size/canvasId/sha256`，将返回的 `upload.fields` 连同文件直接 POST 到 `upload.url`，再调用 `POST /api/v1/uploads/:uploadId/complete`。取消使用 `DELETE /api/v1/uploads/:uploadId`。`sha256` 是客户端声明，直传元数据保存为 `clientSha256`；旧 multipart 接口仍执行服务端 SHA-256 校验。
- COS 模式的内容接口在权限校验后返回短期签名地址；新 CLI 支持该跳转，且不向 COS 转发站点 Token。未升级的 CLI 仍可上传，但下载前建议从网站重新安装新版。
- `GET/PATCH/DELETE /api/v1/assets/:id`；PATCH 支持 `name`、`tags`、`projectIds`；DELETE 移到回收站。
- `POST /api/v1/assets/:id/restore`、`DELETE /api/v1/assets/:id/permanent`；永久删除前必须已在回收站。
- `GET /api/v1/assets/:id/content`，回收站素材不允许读取原文件。素材列表支持 `trash=true`。

imports、changes、revert 必须传 `Idempotency-Key`。同一用户同一画布重复使用同一 key 和同样的修改内容会重放原结果；重试可以携带更新的 baseClock，但不能更换实际修改内容。不同内容复用 key 返回 `IDEMPOTENCY_CONFLICT`。

成功结果包含实际 ID、clock、changeId、创建/更新/删除/未改变条目。错误包含 `code`、`error`、`retryable`、`requestId`；CLI 失败退出码非零。常见错误包括 `AUTH_REQUIRED`、`SCOPE_DENIED`、`VERSION_CONFLICT`、`ASSET_IN_USE`、`PATH_OUTSIDE_ROOT`、`INVALID_MANIFEST`。

## 本地开发与限制

在仓库中可用 `node cli/index.js ...` 替代 `nonomonster ...`，无需全局安装。运行 `npm run pack:cli` 生成 `downloads/nonomonster-cli.tgz`。网站部署后该文件可从页面下载。

默认单文件 100 MiB、每账号素材总量 1 GiB；分别可用 `MAX_UPLOAD_MB`、`MAX_USER_STORAGE_MB` 调整。旧 multipart 上传还需同步 Nginx 的请求体限制。网页和 CLI 上传前检查大小；网页提供统一进度、取消与失败重试，文件传输超时为 15 分钟。业务与画布同步仍采用单实例 SQLite；配置 COS 后，原文件直传、签名下载及图片预览由腾讯云承担，未配置时使用本地磁盘。详见 [COS 存储说明](./COS_STORAGE.md)。MCP 和 HTML 原型运行预览不包含在这一版中。
