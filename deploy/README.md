# 腾讯云部署准备

**2026-12-12：已先部署公网 IP HTTPS 测试入口。** 实际部署状态、访问地址、续期配置与后续域名切换步骤见 [IP 测试部署说明](ip-test/README.md)。下文保留通用发布流程。

本目录提供部署配置，准备阶段不会自动替换当前网站。发布包只包含程序、已构建前端、CLI 包及说明，不包含本地账号、SQLite 数据、素材库、`.env` 或 Token。

## 目标环境

- Ubuntu 24.04，Docker Engine + Compose。
- 现有 Nginx：`nonomonster-nginx`，配置目录 `/opt/nonomonster/nginx`。
- 共用外部 Docker 网络：`nonomonster_default`。
- 新应用不开放主机端口，通过网络别名 `lotus-app:8787` 接入 Nginx。
- 数据卷：`nonomonster-lotus-data`，升级与回滚程序时保留。
- 应用限制 512 MiB / 1 CPU；前端在本机预构建，避免云端构建占用小内存主机。

## 构建与私有启动

从解压后的发布目录执行，实际发布镜像标签见 `release.json`：

```sh
docker build -f deploy/runtime.Dockerfile -t nonomonster/lotus-canvas:RELEASE_ID .
```

设置 `deploy/.env`（不要提交到代码仓库）：

```dotenv
IMAGE=nonomonster/lotus-canvas:RELEASE_ID
ALLOW_PUBLIC_REGISTRATION=false
TLDRAW_LICENSE_KEY=
```

发布包沿用本地构建出的前端行为。正式采用不同的画布 SDK 运行模式时，应重新构建前端，并按项目现有 `TLDRAW_LOCAL_MODE` / `TLDRAW_LICENSE_KEY` 配置说明处理。

```sh
docker compose --env-file deploy/.env -f deploy/compose.production.yaml config --quiet
docker compose --env-file deploy/.env -f deploy/compose.production.yaml up -d --wait
docker exec nonomonster-app node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>r.json()).then(console.log)"
```

## 首次管理员

先在未接公网的容器里创建管理员，再切换 Nginx，避免首次初始化入口在公网等待创建。密码不进入 shell 命令参数或落盘文件：

```sh
set -o pipefail
python3 deploy/bootstrap-admin.py | docker exec -i nonomonster-app node deploy/bootstrap-admin.mjs
```

成功会显示一次个人 Token，用户应自己保存；不要把该输出收集到共享部署日志。已有数据库已初始化时不要重复执行。默认保留邀请码注册，管理员登录后邀请其他人。需要开放自行注册时，显式将 `ALLOW_PUBLIC_REGISTRATION` 改为 `true` 并重启应用。

## 切换域名

确认外网 HTTPS 可用，再进行以下步骤：

1. 将 `/opt/nonomonster/nginx/site.conf` 备份到 Nginx 挂载目录以外，例如本次发布目录下的 `backup/site.conf.before`；不能把备份留成 `*.conf` 混入 Nginx 加载目录。
2. 先验证新配置能解析 `lotus-app`，并检查 TLS 文件存在。
3. 将 `deploy/nginx.site.conf` 安装到 `/opt/nonomonster/nginx/site.conf`，执行 `docker exec nonomonster-nginx nginx -t`；检查失败立即恢复旧文件。
4. 检查通过后执行 `docker exec nonomonster-nginx nginx -s reload`。
5. 通过两个域名验证页面、HTTPS 跳转、登录、注册、`/api/v1`、CLI 下载与文档、文件上传、WebSocket `/sync/`、SSE `/api/events`。

新配置保留证书 HTTP-01 验证目录。现有 Certbot 自动续期与 reload hook 继续适用。

## 回滚与备份

首次上线回滚：先恢复旧 Nginx 文件并校验/reload，确认测试页恢复，再停止新应用。保留新应用数据卷供排查。

后续应用升级：先备份整个数据卷，并保存当前镜像标签；健康检查失败不切代理。SQLite 包含多个房间库及 WAL，简单可靠的备份方式是短暂停应用后备份完整卷，不能只复制运行中的 `lotus.sqlite`。程序回滚和数据恢复分别判断，不能默认旧程序一定兼容未来的数据库变更。

不要使用 `docker compose down -v` 删除持久化卷。没有用户数据迁移需求时，不要把本机 `data/` 一并复制上线。
