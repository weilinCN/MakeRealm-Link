# MakeRealm Link 浏览器小窗

点击工具栏中的 MakeRealm Link 图标，当前网页保持原样，聊天在可移动、可调整大小的独立窗口打开。小窗使用当前浏览器中[官方站点](https://makerealm-link.pristinechant1.chatgpt.site/?window=chat)的登录状态。首次使用时，请在官方页面登录。

## 安装并固定入口

1. 将 ZIP 解压到长期保留的文件夹。打开后应能直接看到 `manifest.json`、`worker.js` 和图标文件。
2. 在 Chrome 地址栏打开 `chrome://extensions`，或在 Edge 打开 `edge://extensions`。
3. 开启「开发者模式」，选择「加载已解压的扩展程序」，选中含 `manifest.json` 的文件夹。企业或学校管理的浏览器若限制本地扩展，请联系管理员。
4. 在浏览器的扩展菜单中，将 MakeRealm Link 固定或显示在工具栏。点击图标即可打开聊天。

如需查看浏览器自带的安装说明，可参考 [Chrome 本地加载指南](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)和 [Microsoft Edge 本地加载指南](https://learn.microsoft.com/microsoft-edge/extensions/getting-started/extension-sideloading)。

## 日常使用

- **切回聊天**　再次点击图标时，扩展会尝试将本次会话里打开的聊天小窗带回前台，并保留你调整过的大小。刷新、转到其他页面、移动标签、重启浏览器或更新扩展后，下一次可能新开窗口。
- **可选快捷键**　默认不占用快捷键。在 Chrome 打开 `chrome://extensions/shortcuts`，或在 Edge 打开 `edge://extensions/shortcuts`，找到 MakeRealm Link，为「激活扩展程序」设置一个未使用的组合键。相关选项见 [Chrome 快捷键说明](https://developer.chrome.com/docs/extensions/reference/api/commands)。
- **跨应用置顶**　普通浏览器小窗会被其他窗口覆盖。如需保持在其他应用上方，请在聊天页顶部或「更多操作」里点击「跨应用置顶」，并保持发起的小窗打开。关闭画中画时会带着草稿回到原窗口。此功能需要浏览器支持[文档画中画](https://developer.chrome.com/docs/web-platform/document-picture-in-picture)。
- **排查问题**　图标出现「!」时请重试。若页面离线，请检查网络后刷新小窗。可直接点击文首官方站点链接，在浏览器标签页继续使用。

## 权限和隐私

扩展只请求 `storage` 权限，在本次浏览器会话的内存中保存用于复用的窗口编号和标签页编号。它根据浏览器提供的加载、移出、关闭等事件放弃旧记录，无法读取标签页网址来逐次核对地址。输入登录信息前，请确认地址栏显示 `https://makerealm-link.pristinechant1.chatgpt.site/`。

扩展不会在任何网页中注入脚本，不申请站点访问、聊天、剪贴板或浏览历史权限，不接触密码、群密钥或聊天内容。它不发消息、不检查未读、不启用自动通信。浏览器处于隐私模式时不可用。聊天页面本身按你的操作与官方服务通信。

## 更新或移除

更新时，用可信来源的新版本替换原文件夹内的文件，然后在扩展管理页点击该扩展的「重新加载」。移除时，在扩展管理页选择「移除」。卸载扩展会保留网站登录状态，共用电脑上请另行退出网页版账号。
