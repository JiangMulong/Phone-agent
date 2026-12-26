# 历史附件和自动续聊

[使用说明](../../README.md#历史附件与自动续聊) · [开发指南](../DEVELOPMENT.md) · [测试规范](../CONTRIBUTING.md) · [生效与重载](../DEVELOPMENT.md#生效与重载)

排查附件问题时先区分历史回看、本轮上传和跨会话续聊。能在手机回看附件，不代表模型在下一轮会收到它。

## 按需读取与缓存

三个引擎的 `read` 支持 `lazyMedia: true`，按会话返回 `{src: "media:…", bytes}` 或 `{audio: "media:…", bytes}`。旧客户端不传参数仍返回完整数据。图片靠近聊天区 240 px 时请求，语音点击时优先请求，合计最多 3 个并发。使用原有鉴权 POST 的 `media` 操作传会话 ID 和 64 位十六进制引用。服务端验证会话与附件归属，客户端复核引擎、对话和占位元素。不要把令牌或附件放进 URL。

Claude Code 和 Antigravity 复用各会话已有的哈希文件。Codex 的 `codex-media.cjs` 使用独立临时 SQLite 存储，最多保留最近 4 个会话的缓存，首次逐条提取，后续按消息标识和更新序号复用。撤回队列、归档或删除后清除对应缓存，桥接退出后可由原记录重建。原库始终只读。冷启动仍有本机解析成本。

## Codex 上传与持久副本

上传失败时，提示会区分创建上传、传输文件和确认上传三个阶段，并标明网络异常、超时或上游 HTTP 状态。多份附件共享 22 秒上传时限。创建或确认接口返回 401 时提示检查 ChatGPT 登录。存储端拒绝传输时只提示访问被拒绝。页面显示的本机桥接 HTTP 400 表示本次提交失败，上游状态单独显示。错误文案只使用预设说明和校验后的状态码。运行 `node test-codex-files.cjs` 可模拟各阶段失败并检查错误脱敏。

手机端 Codex 新图音走 `codex-files.cjs`，参照 [Codex 0.180.0 上传实现](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/codex-api/src/files.rs)。应用服务器没有暴露通用上传 RPC，桥接用 getAuthStatus 在内存取得 ChatGPT 会话，只向固定 ChatGPT 地址发送登录凭证。创建文件、向校验后的签名地址 PUT 二进制、确认完成后，向普通消息、排队或插入传 fileId。禁止重定向，上传前后复核账号和提供方，不接受 API Key。该上传流程依赖 Codex 内部接口，升级后需要复核。不要记录令牌、签名链接、附件正文或请求响应全文。

持久副本保存在私有目录 `~/.local/share/phone-agent/codex-files/files.sqlite`，按内容去重，按会话和文件 ID 关联。续聊新附件只绑定新会话。归档保留副本，永久删除或确认撤回后清理对应关联。明确 RPC 拒绝回滚关联，结果未知时保留副本，先核对发件状态。上传先于消息提交，失败或撤回可能留下云端文件。远端保留时间及文件引用失效后的恢复没有保证。本机只回显已有本地副本，其他客户端上传的未知 ID 显示占位。旧内联消息沿用临时缓存。hostedMedia 表示新附件走文件引用，历史中 hosted 为真的附件不计入内联预警。

## 容量判断与自动续聊

`mediaLimit` 和兼容字段 `voiceLimit` 按 data URL 的 ASCII 字符数计量。仅返回 voiceLimit 的旧服务按原音计量。网页合计历史和队列，并估算草稿风险。后端在收到 `continueFrom` 时检查源轮次、空闲、队列和已存附件。三个引擎共用 `voice-continuation.cjs` 生成最近 8 组问答摘录。Codex 用不可信 additionalContext，其他引擎只在新会话首条出站请求中加背景，不改变手机记录。Claude Code 仍只接收转写文字。未确认发送结果时从侧栏核对，避免重复提交。

手动选择消息截点见[消息分支](branches.md)。原音编码和转写见[语音专题](voice.md)。

## 专项回归

以下命令从项目根目录运行。

- `node test-codex-files.cjs` 和 `node test-codex-file-view.cjs` 使用模拟登录与上传、临时数据库，检查 ChatGPT 登录限定、上传目标隔离、账号变化、失败清理、会话归属、重启后回看、混合历史和容量。线上验证只用独立临时对话和合成数据，检查首轮与追问，运行常规测试不上传文件。

- `node test-codex-media.cjs` 使用内存历史库检查混合附件、旧字段、缓存复用与回收、隔离、撤回和阈值。`node test-voice-continuation.cjs` 使用独立 Codex 和回环模型检查原记录、旧附件隔离、过期拒绝和模拟 fileId 透传。
- `node test-engine-media.cjs` 使用临时目录与模拟进程检查 Claude Code、Antigravity 的按需读取、旧版文件、越权引用、符号链接和续聊。`node test-agy-continuation.cjs` 使用模拟 CLI 检查项目、权限、原音与文字衔接。

- 在 jsdom 26 下运行 `node test-claude-ui.cjs`、`node test-voice.cjs`，检查三引擎滚动加载、语音点播、播放节点复用、请求并发、失败重试、混合计量和单次跳过。真机另测 WebView 播放授权、快速滚动和连续播放。
