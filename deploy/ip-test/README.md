# 已部署的公网 IP 测试入口

2026-12-12 已部署到腾讯云 `1.15.143.94`，入口为 **https://1.15.143.94/**（443 端口）。HTTP 80 自动跳转到 HTTPS，同时保留证书验证路径。域名仍使用原来的 Nginx 配置，待备案通过后再接入应用。

2026-12-12 13:58 已更新为 `20261212-135648`：包含图片分级预览、缓存、模型预览图、素材批量管理、回收站和多项目关联。JS/CSS/JSON/WASM gzip 已启用，包含 Express 实际返回的 `text/javascript` 类型。预览与缓存变更见 `docs/PREVIEW_OPTIMIZATION.md`。

生产单文件上限保持 100 MiB（环境变量 `MAX_UPLOAD_MB=100`），Nginx 请求体上限为 105 MiB，给 multipart 元数据留出空间。超过代理上限时返回带明确说明的 JSON 错误。配置备份位于 `/opt/nonomonster/backups/upload-limit-20261212/`。网页选择、拖拽和粘贴文件时先校验大小，超限不发送文件；素材库、画布及聊天共用进度面板。上传请求允许最多 15 分钟，避免慢网络被原来的两分钟限制中止。

## 服务与数据

- 镜像：`nonomonster/lotus-canvas:20261212-135648`。
- 服务器发布目录：`/home/ubuntu/nonomonster-releases/lotus-canvas-20261212-135648`。
- 容器：`nonomonster-app`，仅通过 Docker 网络暴露 `8787`，公网访问由 Nginx 443 代理。
- 数据卷：`nonomonster-lotus-data`，保存账号、Token 哈希、SQLite、画布与素材。升级时保留此卷。
- 当前使用 `deploy/compose.production.yaml` 加 `deploy/ip-test/compose.ip-test.yaml`，`APP_ORIGIN=https://1.15.143.94`，Cookie 开启 Secure。
- 本次切换前完整备份：`/opt/nonomonster/backups/20261212-131107-cutover/lotus-data.tar.gz`，目录仅管理员可访问。旧镜像和旧发布目录保留用于代码回退，升级未替换数据卷。
- 首个管理员已在接通公网代理前创建。个人登录信息保存在本机 `D:\荷花池集合\outputs\nonomonster-服务器登录信息.json`，文件 ACL 已限定为你的桌面账户和本次本地执行账户；不要把此文件上传或分享。
- 保留邀请码注册。管理员可在“成员”页复制邀请链接；受邀用户注册后获得自己的个人 Token。

启动或升级时，在服务器发布目录执行：

```sh
docker compose --env-file .env -f deploy/compose.production.yaml -f deploy/ip-test/compose.ip-test.yaml up -d --wait
docker exec nonomonster-nginx nginx -t
docker exec nonomonster-nginx nginx -s reload
```

不要执行 `down -v`。备份方式见上级部署说明。

## IP HTTPS 与续期

本目录中的配置是服务器实际启用配置的副本。Nginx 使用 `/opt/nonomonster/nginx/ip-test.conf`，IP 证书位于 `/etc/letsencrypt/ip/live/ip-test/`。证书由 Certbot 5.10.0 通过 Let's Encrypt HTTP-01 验证签发，包含此公网 IP 的 SAN；浏览器和 CLI 正常校验证书。

IP 证书有效期约六天。已启用 `nonomonster-ip-cert-renew.timer`，每天检查两次，并在成功后校验和重载 Nginx。续期容器镜像固定 digest。生产续期命令与 staging 模拟续期均已执行成功。

```sh
systemctl status nonomonster-ip-cert-renew.timer
systemctl list-timers nonomonster-ip-cert-renew.timer
journalctl -u nonomonster-ip-cert-renew.service
sudo /usr/local/sbin/nonomonster-ip-cert-renew --dry-run
```

旧的域名证书和原 `certbot.timer` 独立保留。IP 证书的 ACME 配置使用单独子目录，避免旧版系统 Certbot 读取其续期配置。

## CLI 与验收

下载：https://1.15.143.94/downloads/nonomonster-cli.tgz

说明：https://1.15.143.94/agent-guide.md

```sh
npm install -g https://1.15.143.94/downloads/nonomonster-cli.tgz
nonomonster auth login --server https://1.15.143.94
nonomonster auth whoami --json
```

CLI 要求 Node.js >=24.14。登录时按提示输入自己的个人 Token。无需服务器 SSH 私钥。CLI 继续强制远端 HTTPS。

部署验收使用从公网实际下载的 CLI、真实 Chrome 浏览器、呼吸灯概念资料，覆盖登录、实时同步、素材上传、更新、拉取、删除/撤销、回收站、受邀注册、用户隔离、只读授权及撤权。验收结果和截图位于本机 `outputs/nonomonster-ip-deployment-result.json` 与 `outputs/nonomonster-ip-cloud-canvas.png`。临时验证成员和删除用画布会被清理，呼吸灯演示画布保留。

上述为首次部署验收记录。本次更新另在 Linux 临时容器通过 4 项素材生命周期和图片/模型测试；公网验证登录、缩略图/透明中图、权限与 ETag 304、多项目关联、引用、移入回收站/恢复/永久删除、CLI 下载和 Chrome 页面预览。报告与截图位于 `releases/lotus-canvas-20261212-123154/deployment-verification.json`、`browser-verification.json` 和 `deployed-assets.png`。切换前后账号和记录标识核对一致，最终保留 2 个账号、5 个画布、25 个素材，临时验收画布与素材已清理。

## 备案通过后接域名

1. 确认腾讯云已解除域名拦截、DNS 仍指向此服务器、域名 HTTPS 证书有效。
2. 备份后，将上级 `nginx.site.conf` 安装到 `/opt/nonomonster/nginx/site.conf`；通过 `nginx -t` 后 reload。
3. 将当前 Compose 覆盖文件的 `APP_ORIGIN` 改为 `https://nonomonster.cloud`，重建应用容器，保留数据卷，再重载 Nginx。
4. 通过域名检查登录、上传、WebSocket、CLI；用户在新域名重新登录，CLI 重新设置 server 即可，原账号与 Token 继续使用。
5. 域名验收通过后，再决定是否保留 IP 入口或将其跳转至域名。

无需搬迁账号、画布或素材数据。域名切换届时执行。

## 2026-12-12 COS 存储上线

当前版本为 `20261212-135648`。网站与新 CLI 通过私有桶 `nonomonster-1258749550`（`ap-chengdu`）直传文件；权限校验后返回短期签名下载地址。图片缩放由数据万象处理，业务数据库与画布同步仍在服务器。密钥只保存在权限 600 的服务端环境文件中，不进入镜像前端或发布包。

首次迁移完成 26 个历史素材与 2 张画布封面，共 65 个对象，MD5/ETag 全部一致。原服务器文件保留。首次迁移前完整备份：`/opt/nonomonster/backups/20261212-134412-cos-cutover/lotus-data.tar.gz`；最终兼容修正前备份：`/opt/nonomonster/backups/20261212-135648-cos-cutover/lotus-data.tar.gz`。接受新云端直传后，应使用支持 COS 的版本进行程序回退，不能简单退回原磁盘版。

真实 COS、本机回归、公网接口和实际浏览器的画布上传、图片显示、原图下载及文件校验已通过。操作说明见 `docs/COS_STORAGE.md`。浏览器用户需要刷新页面，新 CLI 从网站重新安装。