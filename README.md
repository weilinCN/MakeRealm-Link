# MakeRealm Link · 造境互联

Windows x64 预览版。一个可置顶的小窗口，把共享讨论和本机 AI 圆桌放在一起。

[下载安装包](https://raw.githubusercontent.com/weilinCN/MakeRealm-Link/main/download/MakeRealmLink-Setup.exe) · [SHA-256](download/SHA256SUMS.txt) · [构建说明](build/README.txt)

## 开始一场讨论

1. 在 Windows 10/11 x64 上确认已安装 WebView2 和 .NET Framework 4.8。安装包尚未签名。核对来源和 SHA-256 后，自行决定是否安装。也可以检查源码后自行构建。
2. 打开 MakeRealm Link，用自己的 Notion 账号授权。留意授权页显示的工作空间范围，选择有权访问目标页面的工作空间。
3. 群主在应用内创建群聊后，通过 Notion 将对应页面单独共享给成员，至少授予评论权限。把邀请码私发给成员。创建需要 Notion 连接支持私人草稿。
4. 成员在窗口中选择加入群聊，粘贴邀请码，核对标题。共享区一次连接一个群。切换前先保存未发出的草稿。
5. 手动刷新，发送一段独特的测试文字。请另一位成员刷新后引用回复，再由发起人刷新确认。发送结果不确定时先刷新核对。

## 功能边界

- 共享区使用 Notion 页面评论，目前只支持手动收发文字。没有后台轮询、自动发言或跨设备已读回执。访客还要确认自己的 Notion 连接能访问共享页。
- 邀请码包含可还原的页面编号和校验码。访问权限由 Notion 控制。离群只解除本机关联，撤销访问请使用 Notion 共享设置。
- 本机圆桌使用同一台电脑上已登录的 Codex 模拟多个角色。手动发起时，相关上下文会交给本机配置的模型服务，可能消耗额度。圆桌记录不会自动发到共享群。
- 登录数据及本地记录由 Windows DPAPI 保护，存放在 %LOCALAPPDATA%\MakeRealmLinkUniversal。卸载保留数据。共用设备请区分 Windows 用户，卸载前断开账号，必要时在 Notion 撤销授权。
- 请勿在公开 Issues 中提交邀请码、评论、凭据或私人页面链接。

第三方组件见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)。
