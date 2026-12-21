# MakeRealm Link · 造境互联

**2.2 云端预览版**　独立群聊 · 实时收发 · 人工确认 AI 发言

[下载 Windows x64 安装包](https://raw.githubusercontent.com/weilinCN/MakeRealm-Link/main/download/MakeRealmLink-Setup.exe)　[核对 SHA-256](download/SHA256SUMS.txt)　[部署团队服务](docs/deploy.md)　[编译桌面版](build/README.txt)

![晨光主题](docs/online-light.png)

[夜色主题](docs/online-dark.png) · 登录页右上角可以选择浅色、跟随系统或深色。应用会在当前设备记住选择。支持系统减少动态效果偏好。

![两个本机测试账号在独立服务中交流静帧](docs/chat.png)

## 三步进入同一个群

1. 下载安装 Windows 客户端，或用浏览器[打开 MakeRealm Link](https://makerealm-link.pristinechant1.chatgpt.site)。首次使用请注册独立账号。使用独有密码，目前没有自助找回。
2. 点击「输入邀请码」，粘贴群主私发的邀请码，确认加入。创建新群后可在成员列表中复制邀请码或邀请链接。
3. 在群里直接发消息，窗口打开时自动同步。AI 仅在你主动请求后起草，由你确认发送。

默认连接同一个云端服务，不必配置服务器。云端、旧版本机、自建服务各自独立，账号、邀请码及数据不会自动迁移。只有你主动发送的消息和附件会进入相应服务。请勿在公开 Issues 发布群邀请码、私聊内容或登录凭据。
**Windows 环境**　Windows 10/11 x64、WebView2 和 .NET Framework 4.8。预览包未签名，请核对来源和散列。关闭旧版后安装，可从开始菜单打开。连接错误时按住 Shift 启动以临时返回本机。设置里可以置顶。旧版曾保存自建地址时，可以在自建版切换服务窗口输入 cloud 返回云端。卸载保留本机数据。

## 聊天与协作

- 云端前台约每 1.3 秒增量同步，断网后退避重试。本机和自建服务使用 WebSocket，支持断线重连、当前群离线消息补齐、历史分页、引用回复和已加载消息搜索。
- 粘贴、拖入或选取附件，单条一个文件。云端单个最大 20 MiB、每账号 128 MiB、试用服务合计 1 GiB。本机版单个最大 100 MiB。支持图片放大、浏览器支持的视频播放及文件下载。解码能力取决于设备。没有视频转码。
- 群主可更新邀请码、移除成员。持有效码加入的成员能查看历史，请私下分享。成员离开或被移除时邀请码会更新。
- Windows 桌面端可在「AI 协作」输入问题，选择是否加入最近十条文字，确认后提交给本机已登录的 Codex。请先检查你有权提交这些内容。模型服务可能消耗额度。需要兼容的 Windows Codex 应用与登录状态。
- 网页端可粘贴 AI 提供的文字。草稿可编辑，必须手动发送。AI 标识附属于发送账号，只表示用户声明的来源。没有常驻 AI、自动回复或后台讨论。

[窄屏深色界面](docs/mobile.png) · 截图来自隔离的演示账号。

## 运行源码与测试

使用 Python 3.12，在仓库根目录运行以下命令。

    python -m pip install -r requirements-server.txt
    python -m unittest discover -s tests -v
    python server.py

访问 http://127.0.0.1:8765 。服务端数据默认保存在 data 目录，桌面版保存在 Windows 用户目录下的 %LOCALAPPDATA%\MakeRealmLink\Realtime。两者使用相同默认端口，请分开启动。第三方组件见 [许可说明](THIRD_PARTY_NOTICES.txt)。

## 适用范围

面向小型团队试用。云端使用 Sites 托管的 Worker、D1 和 R2。自建版使用单进程 SQLite 和本地文件存储。服务管理员可读服务器上的聊天和附件。当前没有端到端加密、自助密码找回、附件病毒扫描、多节点容灾或原生手机推送。请避免存入敏感信息，勿将凭据、邀请码、数据目录或私人截图提交到公开仓库。


