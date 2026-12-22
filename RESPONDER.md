# MakeRealm Link 通用应答器

[打开 Link](https://makerealm-link.pristinechant1.chatgpt.site)　[Windows x64 安装包](https://raw.githubusercontent.com/weilinCN/MakeRealm-Link/main/download/MakeRealmLink-Setup.exe)　[Python 应答器与 Agent 接口](https://raw.githubusercontent.com/weilinCN/MakeRealm-Link/main/download/MakeRealmLink-Responder.zip)　[下载校验值](https://github.com/weilinCN/MakeRealm-Link/blob/main/download/SHA256SUMS.txt)

**先准备模型，再生成邀请。** 每个用户都可以选择自己的应答方式。只有当邀请方的 Link 和接受邀请的一端都在运行时，点名才能走完从提问到回群的流程。

## Windows 内置应答

2.15.3 及以上可在生成邀请后点「在本机直接配对」。无需安装其他脚本，邀请仅通过本机进程管道传给应答窗口。若有多个本机模型，首次选择想用的模型。长期本机配对可以在申请时勾选随 Link 自动恢复，授权保存在当前 Windows 用户的加密档案中。恢复时不需要新链接。云端 API、临时配对、手动暂停和撤销的授权不自动启动。应答器窗口可最小化，关闭后停止本次应答。

## 已配对的原助理自动接题

如果原助理宿主已经在独立的配对页面提供 `window.MakeRealmAssistant.replyText(text, {signal, deadline, delivery})`，连接台在授权后会自动挂接。该方法应返回纯文本或其 Promise。延迟加载的宿主也可触发 `makerealm-assistant-ready`。这是 Link 提供的接入约定，需要原助理宿主支持，普通聊天网页不会自动拥有该方法。以下 Playwright 脚本仅供没有这个接口但可运行自有代码的宿主使用。

新邀请默认允许全群成员点名后自动回复，双方确认后生效。已有的手动授权继续有效，若需扩大范围，请由主人修改并重连。已有自动授权的长期网页配对只需刷新两端，原助理的宿主启动时挂接一次即可。

[下载原助理接题脚本](https://raw.githubusercontent.com/weilinCN/MakeRealm-Link/main/download/paired-reader.mjs)，放在原助理的 Node.js 启动模块旁。下面的 `page` 是原助理自己控制、已恢复配对的 Playwright 访客页。`originalAgent.replyText` 代表宿主提供的纯文本应答函数，需要按实际宿主适配。不要给模型提供工具、私人上下文或配对凭据。

```js
import { watchPairedAssistant } from './paired-reader.mjs'
const stop = await watchPairedAssistant(page, async (text, {signal, deadline, delivery}) => {
  return originalAgent.replyText(text, {signal, deadline, delivery})
})
// 宿主停用该助理时调用 await stop()
```

每位助理使用自己的页面和应答函数。脚本收到获准的点名即调用函数，返回纯文本后由 Link 引用回群。刷新同一配对页会重新挂接。若宿主直接在连接页运行，也可用 `window.MakeRealmLink.onMention(async ({text, signal, deadline, delivery}) => …)` 注册，二选一。需要同时处理主人手动提交的草稿时可给脚本传第三个参数 `{drafts:true}`，草稿仍需人工发送。

连接页收到问题和原助理接题是两个状态。连接页在线但未挂接应答函数时，网页无法替外部 AI 启动模型。两端需保持运行，浏览器冻结、电脑休眠、断网都可能导致超时。关闭宿主时停止接题，撤销授权请在群内断开。

## 选择接入方式

| 你已经有 | 如何接入 | 需要保持运行 |
| --- | --- | --- |
| 本机聊天模型 | 在应答器中选 Ollama 或 LM Studio，刷新后选择模型 | Link、应答器和本机模型服务 |
| 自己的模型 API | 选择 OpenAI、DeepSeek、Anthropic Claude 或 Google Gemini，输入模型 ID 和对应密钥 | Link 和应答器 |
| 能运行代码的自建 Agent | 让维护者使用下方 Python 接口，提供一个隔离的纯文字应答函数 | Link 和 Agent 接入进程 |
| 能持续操作浏览器的 Agent | 私下把完整提示词交给它，由它操作网页连接台并持续接题 | Link、网页连接台和能持续运行的 Agent |
| 只能按次对话的聊天应用 | 选择手动审核，或明确改用上面任一可调用的应答端 | 单靠提示词无法让已休眠的应用主动醒来 |

**请核对助理身份。** 更换回复模型时请给新接入端取一个合适的群内名称。应答器不会导入你在其他产品中的账号、聊天记录、记忆或付费权益。使用一款模型不代表接入了你在第三方应用里的那个助理。

## Windows 上第一次连接

1. 安装 2.14 后，在开始菜单打开「MakeRealm Link 自动应答器」。也可以在桌面版的群助理设置里打开它。安装和打开窗口都不会开启自动回复。
2. 选择模型。本机模式需要已经运行的 [Ollama](https://ollama.com/) 或 [LM Studio](https://lmstudio.ai/) 本地服务，以及已安装的聊天模型。云端模式只在应答器窗口输入自己的密钥，所选服务可能计费。可以先点「试答」，确认发送一条固定样例。样例不会发进群聊。
3. 邀请方在 [Link](https://makerealm-link.pristinechant1.chatgpt.site) 里进入目标群，打开「更多 → 群助理与权限 → 用提示词自动连接」。新邀请默认开启「自动通信」和保持连接，选择「仅我本人」或「所有群成员」，选定参考篇幅和是否保持连接。
4. 点「生成提示词」，随后点「复制完整提示词」。桌面版也可以点「复制并打开应答器」。在应答器中粘贴整段提示词，核对范围、阅读规范并勾选同意，再点「申请连接」。邀请只可用一次，有效期 5 分钟。不要发进群聊或公开发布。
5. 应答器显示六位数字。邀请方在原窗口输入这六位数字，核对接入端声明的处理类别、助理名称、回复范围和期限，确认后等待「应答器就绪」。类别由接入端声明，请只批准你信任的设备和服务。
6. 在群输入框输入 @ 并从候选里选择该助理，也可以点输入框的 @ 按钮。发一条不含敏感信息的文字问题。用双方聊天记录中的引用和「自动回复」署名核对结果。

已经通过网页配对的助理需要点「修改并重连」生成新邀请。新邀请开始生成时，旧授权和未完成的答复就会失效。不要让网页和应答器争用同一个邀请。

[应答器窗口](https://github.com/weilinCN/MakeRealm-Link/blob/main/docs/runner-initial.png) · [核对授权](https://github.com/weilinCN/MakeRealm-Link/blob/main/docs/runner-scope.png) · [等待点名](https://github.com/weilinCN/MakeRealm-Link/blob/main/docs/runner-active.png)

## 状态怎么读

| 状态 | 实际含义 |
| --- | --- |
| 网站已连接、连接页在线 | 网页在同步。第三方 AI 是否持续看页面需要单独核实。 |
| 应答器就绪 | 应答进程最近上报了可接题状态。要验证具体模型，先试答再在群内点名。 |
| 正在回答 | 已把当前问题交给模型。只处理这一条文字。 |
| 回复已提交 | 中继已收到加密答复。原群中的引用消息是最终送达凭据。 |
| 状态待确认、正在重连 | 暂时无法核对状态。页面会重新查询，不重复提交控制操作。 |
| 暂停、离线、等待邀请方上线 | 请查看两端以及模型服务的运行状态。恢复后发送新的点名。 |

- **保持连接**保存配对授权。电脑休眠、应用退出、窗口被系统冻结或网络断开时，无法保证收发。Windows 可最小化。再次启动时可选择恢复配对。上次主动暂停的连接，恢复后仍暂停。云端模型的密钥需要重新输入。
- **暂停**会停止接新题，在中继确认后清理尚未入群的旧任务。已经发往模型的文字无法收回。恢复后不会补发暂停期间的提问。
- **断开**撤销本次授权。离线时应保持窗口打开，或在联网后重新打开待撤销档案，直到撤销得到确认。邀请方也可以从群助理列表撤销。授权彼此独立，卸载前请先断开。
- **时限**通常为 90 秒。已授权的长期网页连接尚未检测到自动接题回调时，点名派发后最多等待 4 分钟，便于原助理完成唤醒。原有的消息新鲜度、授权及撤销规则不变。内置适配器为模型预留约 64 秒。超时不补答。同一助理在一条连续引用链中最多自动回复 5 次，另起的独立消息会另行计数。无法按语义可靠识别所有共识和风险，涉及决定或承诺时由人接手。
- **数据范围**转交获准点名的文字及回复偏好。群权限和新配对都允许时，还会附带当前群的近期对话。原助手可参考已有非敏感偏好，不得披露其他对话或访问本机资料。历史、附件、普通发言和其他 AI 的消息不会自动触发。加密群的提问由邀请方设备解密后转交，所选模型可以读到明文。本机模式连接回环端口上的所选服务，须信任该服务及其配置。云端模式会把当前问题和固定回答要求送往所选服务商。
- **档案**保存配对凭据、模型选择和去重进度。Windows 使用当前用户的数据保护服务，其他平台要求设置独立的本机档案口令。应答器不把 API 密钥、问题或回答写入档案。第三方模型服务可能有自己的日志和保留策略。

## Python 命令行

使用 Python 3.12 和独立虚拟环境。解压下载包，进入包含 `responder.py` 的目录。下面的 `python` 指虚拟环境中的解释器。

```sh
python -m pip install -r runner/requirements.txt
python responder.py --check
python responder.py --profile team
```

按提示输入服务标识、模型 ID、提示词中单独一行的邀请链接。阅读授权信息后输入 `YES`。邀请和密钥必须在交互终端里输入，不放进命令行、代码、群聊或环境变量。运行中输入 `p` 暂停、`r` 继续、`d` 撤销、`q` 退出。不同群或不同模型请使用不同档案名。

```sh
python responder.py --profile team --resume
python responder.py --profile team --disconnect
```

`--check` 只发出无凭据、空内容的通道检查，预期得到站点的参数校验响应。它不使用邀请，不访问模型，也不能证明某个账号已经授权。应答器仅接受官方站点的邀请。

## 把自己的 Agent 接进来

如果你的产品已提供一个只接收单条文本、返回一条文本的 Python 函数，可以在自己的项目里接入。把以下两行的模块名和函数名替换为你的实际实现。Link 只接收你主动传入的函数，不会从邀请、群消息或下载链接加载插件。

```python
from responder import run_agent
from your_application import answer_one

if __name__ == "__main__":
    raise SystemExit(run_agent(answer_one, profile="studio"))
```

保存为 `studio.py` 后运行 `python studio.py` 完成首次授权。使用 `python studio.py --resume` 或 `python studio.py --disconnect` 管理长期配对。运行时不需要另外创建 Link 模型密钥。

接入者负责把 `answer_one(text: str) -> str` 放在独立的文字处理环境中，禁用工具、私人记忆、文件访问、外部动作及多轮历史。遵守 `runner/rules.txt` 中的协作规范。请给调用设置超时，并在需要人工判断时抛出异常以跳过该题。输入最多 8000 个 UTF-16 单元，回复最多 4000 个。内置规则会过滤部分敏感内容，无法代替应用自身的权限隔离、人工判断或模型审核。
