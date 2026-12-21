# 团队服务部署

同一团队只需管理员操作一次。准备一台安装 Docker Compose 的 Linux 主机，以及指向该主机的独立域名。允许入站 TCP 80 和 443。不要向公网开放 8765。确认服务器磁盘、备份和流量预算符合需要。

在仓库根目录创建仅管理员可读的 .env 文件。MRL_HOST 填纯域名，不含协议和路径。将示例值换成独立的随机长注册码，避免使用账号密码。

    MRL_HOST=chat.example.com
    MRL_REGISTRATION_CODE=replace-with-random-team-code

可以用 python -c "import secrets; print(secrets.token_urlsafe(32))" 在管理员本机生成。请勿提交 .env。启动前确认两个变量均已替换。

    docker compose config --quiet
    docker compose up -d --build
    docker compose ps

Caddy 负责 HTTPS 和 WebSocket 反向代理。浏览器打开团队 HTTPS 地址，确认显示正确域名。用团队注册码创建账号，建群后私发邀请链接。团队注册码控制账号注册，群邀请码控制加入具体群聊。二者可以独立更换。不要把注册码写进公开链接。

## 上线验收

1. 使用两台设备和不同账号，在同一服务注册登录。检查错误注册码被拒绝。
2. 加入同一群，确认双方在线，互发独特文本与引用回复，核对两端显示的账号。
3. 轮流上传图片、短视频和文档。检查放大、播放、拖动进度和下载文件一致性。
4. 断开一端网络，另一端发送消息，恢复网络后确认补齐。移除一名成员，检查旧邀请码失效及附件拒绝访问。
5. 手动生成一条 AI 草稿，检查未确认前对方看不到，发送后显示 AI 标识。

## 运维边界

保持单个 chat 实例。默认每个账号附件上限 2 GiB，整个服务默认 10 GiB，可在 chat 的 environment 设置 MRL_STORAGE_GIB。单群上限 128 人，每账号最多 64 个群。配额是逻辑限制，请另行监测实际磁盘占用。反向代理后部分速率限制按代理地址共享。

备份前使用 docker compose stop chat，完整备份 chat_data 卷中的数据库和 files 目录，妥善加密保存，然后 docker compose start chat。恢复时先在隔离环境验证备份。避免使用会删除卷的命令。更新前备份，在新版本仓库执行 docker compose up -d --build。生产使用前请安排公网访问测试、负载测试、安全评审和恢复演练。
