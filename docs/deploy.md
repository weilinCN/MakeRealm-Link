# 团队服务部署

本文适用于 **2.10 Python 自建版**。聊天和附件由团队服务器保存，服务端可读。需要云端的身份验证或加密群功能时，请参阅 [Worker 部署说明](../cloud/README.md)。直接使用现成云端服务的成员可从[登录与加入群聊](../README.md#三步进入同一个群)开始。

## 首次部署

同一团队只需管理员操作一次。准备一台安装 Docker Compose 的 Linux 主机，以及指向该主机的独立域名。允许入站 TCP 80 和 443。不要向公网开放 8765。确认服务器磁盘、备份和流量预算符合需要。

在仓库根目录创建仅管理员可读的 .env 文件。MRL_HOST 填纯域名，不含协议和路径。将示例值换成独立的随机长注册码，避免使用账号密码。

    MRL_HOST=chat.example.com
    MRL_REGISTRATION_CODE=replace-with-random-team-code

可以用 python -c "import secrets; print(secrets.token_urlsafe(32))" 在管理员本机生成。请勿提交 .env。启动前确认两个变量均已替换。

    docker compose config --quiet
    docker compose up -d --build
    docker compose ps

Caddy 负责 HTTPS 和 WebSocket 反向代理。浏览器打开团队 HTTPS 地址，确认显示正确域名。用团队注册码创建账号，设置 8–128 个字符的密码。建群后私发邀请链接。团队注册码控制账号注册，群邀请码控制加入具体群聊。二者可以独立更换。不要把注册码写进公开链接。

## 从旧版升级到 2.10

2.10 启动时自动补充群助理、群权限、消息署名、项目、广场与入群申请表。请同步 access_board.py。请同步完整网页目录。自建 Python 版支持点名和群权限，一次性提示词配对需使用公网 Worker 版。

1. 在原 Compose 项目目录运行 `docker compose stop chat`。完整备份 `chat_data` 卷，包括 `link.sqlite3`、数据库相关文件和 `files` 目录。妥善加密保存，在隔离环境验证备份可恢复。
2. 更新代码，保留原来的 `.env`、Compose 项目名和数据卷。使用配套的 `server.py`、`access_board.py` 和整个 `web/` 目录，包含画廊图片 `shore.webp`、引导、头像和 AI 协作资源。
3. 运行 `docker compose config --quiet` 检查配置，再运行 `docker compose up -d --build` 和 `docker compose ps`。服务启动会自动在 SQLite 中补充 `user_profiles` 和 `user_portraits` 表。旧账号保留原用户名和头像底色。个人照片存于数据库，附件存于 `files`。

**自建版无需手动运行 SQL。** 只有单独维护云端 Worker 的管理员才需要按 [D1 迁移说明](../cloud/README.md#d1-setup-and-upgrades)应用 [2.7 升级脚本](../cloud/upgrade-2.7.sql)。

## 上线验收

1. 使用两台设备和不同账号，在同一服务注册登录。检查错误注册码被拒绝。确认画廊图片正常显示，登录前可打开「体验导览」。无群聊的账号首次进入且未使用邀请链接时，应看到新手引导。试一次「跳过」和「设置 → 重看新手引导」。
2. 另一账号通过邀请链接进入，确认直接显示加入流程。加入同一群后，互发独特文本与引用回复。换一次风景头像，上传并裁切一张测试照片，修改显示名，核对对方的聊天界面和成员列表。确认仍可用原用户名登录。
3. 轮流上传图片、短视频和文档。检查放大、播放、拖动进度和下载文件一致性。
4. 断开一端网络，另一端发送消息，恢复网络后确认补齐。
5. 在「设置 → 连接 AI」核对当前设备的入口。网页版可复制提示词并粘贴回复。Windows 桌面版可在用户确认后测试本机 Codex。用示例文字起草，点「填入聊天框」，确认发送前对方看不到草稿，发送后显示 AI 标识。
6. 最后移除一名成员，检查旧邀请码失效，被移除的账号无法再下载群附件。双方没有其他共同群聊时，检查对方也无法再次读取照片头像。

## 运维边界

保持单个 chat 实例。默认每个账号附件上限 2 GiB，整个服务默认 10 GiB，可在 chat 的 environment 设置 MRL_STORAGE_GIB。单群上限 128 人，每账号最多 64 个群。配额是逻辑限制，请另行监测实际磁盘占用。反向代理后部分速率限制按代理地址共享。

日常备份按升级步骤停服并完整复制数据卷，完成后运行 `docker compose start chat`。避免使用会删除卷的命令。生产使用前请安排公网访问测试、负载测试、安全评审和恢复演练。
