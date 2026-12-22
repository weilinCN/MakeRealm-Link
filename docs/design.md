# MakeRealm Link 2.6 界面设计与验证

这一版服务于阅读对话、找到未读、回复和发送附件。桌面窗口同时显示群列表和会话，窄屏一次只显示一层。主操作使用蓝色，双环、浅蓝与淡紫构成品牌识别。新界面用 Web 技术实现，适用于浏览器和 Windows WebView2。本页记录如何把 Apple 的平台建议应用到网页，未经过 Apple 认证。

## 官方依据与产品取舍

| Apple 官方章节 | 在 MakeRealm Link 中的做法 |
|---|---|
| [材质 Materials](https://developer.apple.com/design/human-interface-guidelines/materials) | 侧栏、工具栏、输入区使用分层和半透明背景，保留内容的实色阅读表面。表现方式为 CSS 和 WebGL。系统要求减少透明度时，主要操作区改用实色。 |
| [工具栏 Toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars) | 返回和收起侧栏在左侧，会话名标明当前位置，搜索和更多操作在右侧。较窄时标题左对齐，群文件移到「更多」。点击群名仍可查看成员。 |
| [侧栏 Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars) | 大窗口保留可收起的侧栏。宽度不超过 680 CSS 像素时，群列表和对话分屏显示。断点根据内容实际占宽确定。 |
| [字体 Typography](https://developer.apple.com/design/human-interface-guidelines/typography) | 采用平台系统字体和相对字号。以 iOS 正文默认 17 pt 为参考，在 16 CSS 像素的浏览器默认字号下，手机聊天正文为 17 CSS 像素，桌面为 16。辅助文字与正文保持层级。 |
| [辅助功能 Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility) | iOS 默认控件尺寸为 44 × 44 pt，macOS 为 28 × 28 pt。网页使用 CSS 像素为近似设计目标，手机主操作不小于 44 × 44 CSS 像素。原生点数和 CSS 像素不是同一种计量。对小号正文采用 4.5∶1 对比度目标。 |
| [动效 Motion](https://developer.apple.com/design/human-interface-guidelines/motion) | 发送反馈缩短至 225 毫秒，会话进入收短为 180 毫秒。双环可暂停，尊重设备和应用内的减少动态效果设置。 |

## 已执行的检查

- 在 Edge 的本地独立测试环境，覆盖 320、375、390、430、680、681、768、1024、1121 和 1360 CSS 像素宽度。聊天区与消息列表均无横向溢出。修正 1121 宽度下的标题与成员工具重叠后，十个宽度全部通过。
- 核对返回、群名、搜索、更多、附件、表情、AI、发送的可见按钮。五个手机布局的最小操作边长为 44 CSS 像素。窄屏实测可从「更多」打开群文件。
- 用 sRGB 相对亮度计算气泡文字对比度。浅色发出气泡的白字与最亮蓝色端点从 3.68∶1 调整为 5.08∶1，深色发出气泡为 5.21∶1。收到消息的文字与实色背景分别为 14.21∶1 和 13.56∶1。以上仅覆盖已测颜色组合。
- 两个隔离浏览器账号在本地 Worker 测试了加密图片、播放视频、下载原件和引用回复。四份原件完整一致。聊天截图均来自本地演示账号。
- 使用 [未读回归脚本](../tests/inbox-ui.py) 在本地模拟单群请求失败、重发、后台收信、重开后 4 条未读、170 条分页和加密群未解锁。另在本机 Python 服务上实测了两个独立浏览器配置之间的 WebSocket 收发。以上结果不代表异地安装或跨网络收发通过。
- 仍需在实际 iPhone、Android 设备上复核触控、键盘遮挡、字体放大和系统读屏。Windows 与通用浏览器没有原生 Apple Liquid Glass 和 Dynamic Type 组件。
