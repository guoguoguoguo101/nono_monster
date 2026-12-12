# AI Agent 作品同步接口设计

状态：本文保留原始设计。第一版 `/api/v1`、CLI、个人上传 Token、私有画布授权与 Agent 提交历史现已实现；实际使用和当前边界见 [AGENT_CLI.md](./AGENT_CLI.md)。MCP 与交互原型预览仍为后续设计。

## 1. 呼吸灯案例的实际起点

用户确认当前处于概念图阶段，尚未制作可运行的交互原型。当前工作区已有原始概念图、三个外观方向、PDF 与 Word 方案。将这些内容作为同一个设计项目同步到画布，之后逐步追加交互原型、结构设计、实现资料和验证记录。

调研起点是团队共享的 React/tldraw、Express、SQLite 系统，已有 Cookie 登录、文件上传和多人同步。第一版现已补齐 PAT/Bearer 鉴权、Agent 操作接口、导入绑定及私有画布权限；交互网页预览仍待后续实现。

源码接入点：

- `server/auth.js`：当前 Cookie 会话鉴权。
- `server/app.js`：现有上传、业务 action、SSE、WebSocket。
- `server/rooms.js`：画布同步房间与 SQLite 存储。
- `src/canvas/helpers.js`：素材放置为图片或文件卡片。
- `shared/file-card.js`：两端共享的自定义图形校验。
- `src/components/Preview.jsx`：当前图片、PDF、视频、GLB 预览。

## 2. 用户与 Agent 的使用过程

1. 用户在网站为指定画布创建 Token，授予读取、上传、修改范围。
2. Agent 在本地生成或维护 `nono.project.json`，明确要同步哪些资料。
3. CLI 校验清单及文件，计算 SHA-256，检查图片尺寸；不执行项目内的脚本。
4. 可选运行 `project plan`，查看将新增、更新、移除的对象以及布局变化。
5. `project push` 上传缺失文件，然后提交一批画布操作。
6. 网站出现资料分区、图片、说明与方案卡片；在线成员通过原有同步连接看到结果。
7. 返回 `canvasUrl`、实际新增/更新的元素 ID、提交 ID 和画布时钟，Agent 可继续检查或修改。
8. 再次 push 使用项目与条目的稳定标识更新对应内容，不重复创建整套卡片。

呼吸灯初次导入可分为“设计说明”“外观方向”“方案资料”三个分区。未制作的交互原型不生成空卡片；后续有实际文件时再追加“交互原型”分区。

## 3. 上传清单与绑定

示例见 `examples/breathing-lamp/nono.project.json`，引用的是当前工作区实际存在的文件，没有占位的原型文件。

- `schemaVersion`：清单协议版本，独立于 tldraw 的内部 schema 版本。
- `project.key`：项目在目标画布中的稳定标识。
- `sections[].key`：分区稳定标识，用于生成与复用 frame/标题。
- `items[].key`：材料稳定标识；文件改名、内容更新时保持 key。
- `items[].kind`：首版支持 `note`、`image`、`document`。
- `items[].path`：相对清单目录的文件路径，仅由本地 CLI 解析；不会作为服务器磁盘路径使用。
- `items[].body`：说明文字。
- `layout.preserveExistingPositions`：更新已有条目时保留网页中调整过的位置和大小。

工作区示例为引用已有资料使用了 `../` 路径。CLI 必须显示最终解析的文件清单，自动化执行时要求这些文件全部位于用户授权的本地工作区范围内。服务端只接受素材 ID，不解析这些本地路径。

服务端绑定 `(canvasId, projectKey, itemKey)` 与 `shapeId`，并记录素材内容 hash、已同步字段与最后提交信息。图形 `meta` 保存可识别的项目和条目标识。素材 ID、图形 ID、项目 ID 分别使用，避免把删除图片元素误当作删除文件。

默认只同步清单显式列出的文件，不扫描上传整个工程；账号配置、Token、`.env`、依赖目录和原始 Agent 会话不作为默认上传内容。

## 4. 推荐 CLI 合同

以下保留设计时的命令合同；当前已提供独立 CLI 包，可用命令以 `nonomonster --help` 与使用说明为准。

```sh
nonomonster auth login --server https://nonomonster.cloud
nonomonster project validate ./nono.project.json --json
nonomonster project plan ./nono.project.json --canvas <canvasId> --json
nonomonster project push ./nono.project.json --canvas <canvasId> --json
nonomonster canvas inspect <canvasId> --project codex-breathing-lamp --json
nonomonster canvas apply <canvasId> --file ./changes.json --json
nonomonster history list --canvas <canvasId> --json
```

设计要求：

- `push` 是高层业务命令，自动完成缺失素材上传、引用替换、初次布局与批量提交。
- `plan` 不修改远端画布，也不要求人工交互确认才能执行已授权的 push。
- `--json` 时 stdout 只输出一份结构化结果，进度信息写 stderr；错误有稳定代码、非零退出码和是否可重试的标志。
- 无凭证时明确返回 `AUTH_REQUIRED`；自动化模式不挂起等待输入。Token 从本地受限配置或环境变量读取，不通过命令参数回显。
- 首版以本地向网站同步为主。`pull` 如要支持，必须定义网页修改与本地清单的映射及冲突处理，不能承诺任意 tldraw 内容无损反向生成工程。

典型成功结果字段：`canvasId`、`canvasUrl`、`projectKey`、`changeId`、`clock`、`created[]`、`updated[]`、`unchanged[]`、`warnings[]`。条目中返回 `itemKey` 与 `shapeId`，方便后续精确修改。

## 5. 推荐 HTTP API

这些是待实现的 Agent API，不是现有 Cookie 接口的别名。浏览器和 Agent 复用领域服务及权限校验，避免各自实现上传、布局或删除规则。

1. `GET /api/v1/capabilities`
   返回协议版本、支持的条目/操作类型、文件大小与批量条数限制。
2. `POST /api/v1/assets`
   multipart 上传一个文件，流式写盘；服务端计算 hash，校验实际内容、类型和大小，返回 `assetId`、hash、尺寸。上传本身不在画布创建元素。
3. `GET /api/v1/canvases`
   返回当前账号与 Token 范围内可见的画布，支持名称查找。
4. `GET /api/v1/canvases/:id/scene?projectKey=...`
   返回同一读取事务下的 `clock`、元素 ID、名称、类型、位置/大小、分组、素材引用与可编辑字段。可附已有缩略图，帮助 Agent 识别“右上角图片”。
5. `POST /api/v1/canvases/:id/imports`
   接收已去除本地路径的清单、`itemKey -> assetId` 映射、`baseClock`、`dryRun`。由服务端生成与校验初次布局或差异操作；`dryRun=true` 不写画布。首次导入与更新使用同一个接口。
6. `POST /api/v1/canvases/:id/changes`
   提交元素级批量操作及 `baseClock`，一次提交产生一个 `changeId`。支持 `dryRun`。使用 `Idempotency-Key` 避免网络重试重复写入。
7. `GET /api/v1/canvases/:id/changes/:changeId`
   查询实际提交状态与结果，用于超时后的对账，不盲目重发。
8. `POST /api/v1/canvases/:id/changes/:changeId/revert`
   有条件地撤销该提交涉及的字段，需检查当前版本；如果后来有相关修改则返回冲突，不能整张画布恢复旧快照。

接口错误至少区分 `AUTH_REQUIRED`、`SCOPE_DENIED`、`INVALID_MANIFEST`、`ASSET_MISSING`、`VERSION_CONFLICT`、`IDEMPOTENCY_CONFLICT`、`QUOTA_EXCEEDED`。错误响应包含 `requestId`、`code`、`message`、`retryable` 和必要的冲突详情。

## 6. 元素级修改

Agent 先读取 scene，根据 `shapeId` 提交语义操作，服务器转换成合法的 tldraw 记录。不要要求 Agent 自己维护内部 record schema、排序索引和图片关联记录。

第一批可支持：

- `insertImage` / `insertDocument` / `insertNote`。
- `replaceImage`：更换素材，默认保留已有位置与尺寸。
- `updateText` / `moveShape` / `resizeShape`。
- `removeShape`：移除指定元素；不删除共享素材文件。

示例：删除某幅概念图、调整说明文字，具体 ID 与 clock 必须取自真实 scene 查询。

```json
{
  "baseClock": 42,
  "operations": [
    { "op": "removeShape", "shapeId": "shape:example-concept" },
    { "op": "updateText", "shapeId": "shape:example-note", "text": "保留纯灯光方向，继续细化结构。" }
  ]
}
```

更新约定：

- 本地文件内容改变，只更新绑定条目的素材引用；未改变的文件不重复上传。
- 默认保留人工移动、缩放、评论及无关图形。
- 清单中不再出现一个条目，默认不删除远端元素；删除用显式操作，或单独声明仅清理本项目托管元素的策略。
- 本地和网页同时修改同一字段时返回冲突。重新读取后再生成变更，不能无条件覆盖。
- 首版使用房间 `baseClock` 做保守冲突检测；后续才优化为单元素/字段前置条件，减少无关编辑造成的重试。
- 一批操作全部校验通过才写入，校验包括素材存在、画布权限、父子关系和允许字段；不能留下悬空图片、绑定或子元素。

## 7. 对接现有 tldraw 同步

服务端通过同一个 `rooms.get(canvasId)` 房间实例的存储事务修改记录，并由该实例同步给在线浏览器。使用当前安装版本支持的 `room.storage.transaction(...)`，在事务内检查 clock 并提交差异；复用 schema 校验。不要绕开房间修改 SQLite 文件，也不要用全量快照覆盖在线内容。

当前依赖的 `TLSocketRoom.updateStore` 已标记弃用；新增实现优先用 `storage.transaction`。Agent REST 修改与浏览器 WebSocket 修改必须覆盖并发验证。

事务边界需要明确：文件上传、业务库和画布房间库之间不是一个天然的跨库事务。先准备素材，再原子提交画布记录；失败的未引用素材延后清理。幂等提交标记应与图形改动处于同一个房间数据库事务边界，业务库中的导入状态可据此恢复和对账。不能只在业务库先写“成功”，随后再修改画布。

人工导入绑定、版本历史、逆向操作与操作日志均是待新增的数据结构，现有全局业务 revision 不能直接充当某个画布的版本历史。

## 8. Token 与当前团队权限

在 Cookie 登录之外新增个人访问 Token：随机生成、仅首次显示原文、数据库存 hash；具有名称、过期时间、撤销状态、所属用户、允许的画布与 scope。每次调用检查用户仍有效。

首版 scope 可采用 `canvas:read`、`assets:upload`、`canvas:write`。永久删除素材、管理成员、改账号等不属于作品同步 Token 的默认权限。Token 的能力只能收窄，不能扩大账号原有权限。

现有网站所有登录成员共用团队空间。“每个人的作品完全隔离”需要另行增加空间/项目权限模型；不能只加 Token 就宣称已有租户隔离。

## 9. MCP

第一版先完成同一套领域服务、API、CLI；MCP 以薄适配层调用同一 SDK，避免复制业务规则。

本地 MCP 可暴露 `inspect_canvas`、`plan_project_sync`、`sync_project`、`apply_canvas_changes`、`get_change_result`。输入输出提供 JSON Schema，工具描述明确读写影响。涉及本地文件的工具只在已授权目录内读取文件。

远程 MCP 可以查询和修改远端画布；本地目录上传由本地 CLI 或本地 MCP 执行。远程服务不能仅凭客户端传来的本地路径读取用户磁盘。

## 10. 后续交互原型

等呼吸灯实际做成 HTML/CSS/JS 页面，再新增 `prototype` 条目：静态构建产物、入口文件、封面、运行尺寸和不可变版本；可选附源文件供下载。打包前在本地构建，服务器不执行任意上传工程的 npm 安装或构建脚本。

画布增加 prototype 卡片，点击后进入隔离预览。使用无主站登录 Cookie 的独立预览站点，并约束 iframe sandbox/CSP；跨窗口消息检查来源与消息 schema。主站现有 `/api/files/:id` 对非白名单文件强制下载，不能直接改为同源执行 HTML。ZIP 若要支持，需限制解压后体积、文件数、路径穿越和符号链接。

原型卡片通过 `artifactId/revisionId` 指向包，更新包版本保留卡片位置。修改原型内部图片，需要修改本地源文件并发布新版本，或为该原型另行定义可编辑参数；删除画布图片的接口不能自动编辑任意 HTML 内部内容。

## 11. 落地顺序与验收

第一期：Token、scene 查询、素材上传、概念资料 import、元素批量 changes、轻量 CLI。用当前呼吸灯材料完成真实端到端验证。

第二期：历史查询、有条件撤销、本地 MCP、局部冲突优化。

第三期：在已有可运行原型后实现隔离预览和原型版本发布。

第一期验收：

1. 呼吸灯说明、原图、三个外观方向及方案文件导入到指定画布。
2. 再次提交完全相同的清单不新增图形、不增加重复素材。
3. 换一幅图只更新对应条目，人工排版与评论保留。
4. 按图形 ID 移除图片后，素材文件及其他画布引用仍正常。
5. 两个浏览器保持在线时，CLI 的修改实时同步；旧 clock 提交返回冲突。
6. 网络响应丢失后使用同一幂等 key 查询/重试，不产生重复操作；重启后仍可对账。
7. 失效 Token、越范围画布、缺失素材、非法记录均被拒绝；失败批次不留下部分画布改动。
8. 运行日志与 JSON 输出不泄漏 Token，本地未列入清单的文件不会上传。

## 参考

- tldraw TLSocketRoom：https://tldraw.dev/reference/sync-core/TLSocketRoom 。实现时以仓库锁定的 5.7.0 本地声明与源码为准。
- MCP server tools：https://modelcontextprotocol.io/docs/learn/server-concepts 。
- iframe sandbox：https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe 。
