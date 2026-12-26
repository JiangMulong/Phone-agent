# 开发指南

[项目首页](../README.md) · [开发规范与测试](CONTRIBUTING.md) · [Agent 注意事项](../AGENTS.md)

## 历史附件和自动续聊

三个引擎的 `read` 支持 `lazyMedia: true`，按会话返回 `{src: "media:…", bytes}` 或 `{audio: "media:…", bytes}`。旧客户端不传参数仍返回完整数据。图片靠近聊天区 240 px 时请求，语音点击时优先请求，合计最多 3 个并发。使用原有鉴权 POST 的 `media` 操作传会话 ID 和 64 位十六进制引用。服务端验证会话与附件归属，客户端复核引擎、对话和占位元素。不要把令牌或附件放进 URL。

Claude Code 和 Antigravity 复用各会话已有的哈希文件。Codex 的 `codex-media.cjs` 使用独立临时 SQLite 存储，最多保留最近 4 个会话的缓存，首次逐条提取，后续按消息标识和更新序号复用。撤回队列、归档或删除后清除对应缓存，桥接退出后可由原记录重建。原库始终只读。冷启动仍有本机解析成本。

手机端 Codex 新图音走 `codex-files.cjs`，参照 [Codex 0.180.0 上传实现](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/codex-api/src/files.rs)。应用服务器没有暴露通用上传 RPC，桥接用 getAuthStatus 在内存取得 ChatGPT 会话，只向固定 ChatGPT 地址发送登录凭证。创建文件、向校验后的签名地址 PUT 二进制、确认完成后，向普通消息、排队或插入传 fileId。禁止重定向，上传前后复核账号和提供方，不接受 API Key。该上传流程依赖 Codex 内部接口，升级后需要复核。不要记录令牌、签名链接、附件正文或请求响应全文。

持久副本保存在私有目录 `~/.local/share/phone-agent/codex-files/files.sqlite`，按内容去重，按会话和文件 ID 关联。续聊新附件只绑定新会话。归档保留副本，永久删除或确认撤回后清理对应关联。明确 RPC 拒绝回滚关联，结果未知时保留副本，先核对发件状态。上传先于消息提交，失败或撤回可能留下云端文件。远端保留时间及文件引用失效后的恢复没有保证。本机只回显已有本地副本，其他客户端上传的未知 ID 显示占位。旧内联消息沿用临时缓存。hostedMedia 表示新附件走文件引用，历史中 hosted 为真的附件不计入内联预警。

`mediaLimit` 和兼容字段 `voiceLimit` 按 data URL 的 ASCII 字符数计量。仅返回 voiceLimit 的旧服务按原音计量。网页合计历史和队列，并估算草稿风险。后端在收到 `continueFrom` 时检查源轮次、空闲、队列和已存附件。三个引擎共用 `voice-continuation.cjs` 生成最近 8 组问答摘录。Codex 用不可信 additionalContext，其他引擎只在新会话首条出站请求中加背景，不改变手机记录。Claude Code 仍只接收转写文字。未确认发送结果时从侧栏核对，避免重复提交。

## 1. 从一次请求理解架构

```text
Android WebView / Chrome
    │ GET / 加载 mobile.html，POST / 提交操作
    ▼
127.0.0.1:8787  bridge.cjs ─── 只读 SQLite ─── ~/.codex/
    │
    ├── rpc.cjs ─── mobile.sock ─── codex app-server ◀── Termux CLI --remote
    │
    └── engine-client.cjs ─── engine.sock ─── engine-host.cjs
                                           ├── claude.cjs ─── claude-run.cjs ─── supervisor → PRoot → Claude CLI
                                           └── antigravity.cjs ─── 复用 claude.cjs ─── supervisor → agy / agy acp
```

- `daemon.sh` 用 `flock` 串行启动，先通过 `shared.cjs` 短连接探测 `thread/loaded/list`。需要时从主目录启动共享服务。
- `start.sh` 先确保共享服务可用，再通过 HTTP 探测桥接服务。运行中的 Node 不会因再次执行脚本而重载代码。
- 桥接按需启动独立常驻的 Node 后台 `engine-host.cjs`，通过私有 Unix socket 转发 Claude Code 和 Antigravity 请求。后台分别维护两个引擎的会话、活动任务和队列。CLI 仍按轮启动，两个引擎的凭据和历史各自保存。
- `rpc.cjs` 懒加载长连接，执行 `initialize` 和 `initialized`，按请求 ID 分发结果。断线后下次调用重新连接。服务端提问和审批由 prompts.cjs 按连接维护，详情见第 7 节。
- `bridge.cjs` 每次 GET 都从磁盘读网页。POST 由 `api()` 路由。列表和历史主要读 SQLite，运行状态及写操作走 Codex RPC。Chrome 和 APK 能看到相同对话，但各自决定当前选择。
- `mobile.html` 在页面可见时约每 1.3 秒轮询，侧边栏打开时每 2 秒查状态，底栏每 0.5 秒刷新计时。它没有直接订阅 Codex 事件。

## 2. 目录与职责

| 路径 | 用途 |
| --- | --- |
| `preview/` | index.cjs 处理文件访问与解析，viewer.js 和 viewer.css 提供查看器，test.cjs 做本地回归测试 |
| `mobile.html` | 主页面、内联 CSS 和脚本。查找函数名定位，见下节 |
| `bridge.cjs` | 本地 HTTP、配对、参数校验、SQL 查询、消息格式转换和 RPC 分派 |
| `engine-client.cjs` | 从桥接经私有套接字访问引擎后台，按需拉起后台 |
| `engine-host.cjs` | Claude Code 与 Antigravity 的独立常驻后台，管理会话和每轮任务 |
| `rpc.cjs` / `shared.cjs` | 应用长连接 / 启动探测用短连接 |
| `titles.cjs` | 普通与归档列表标题、时间占位名、首轮命名与手动重命名串行处理 |
| `projects.cjs` | 项目列表、目录浏览、创建、改名、移除和移动对话 |
| `lifecycle.cjs` | 归档列表、归档、恢复、永久删除和并发保护 |
| `settings.cjs` | 模型分页、推理强度校验、按对话串行应用设置 |
| `status.cjs` / `sidebar.cjs` | 独立 CLI 写锁检测、打断 / 多会话状态分类及队列数量 |
| `start.sh` / `daemon.sh` / `open.sh` / `cli.sh` | 启动入口、共享服务、授权浏览器、按 ID 接入终端 |
| `schema/` | Codex 协议生成快照。查方法看 ClientRequest.ts，查参数看 v2/，运行时不编译这些文件 |
| `android/` | Main.java、AndroidManifest.xml、res/、build.sh、SDK 和本机构建产物。当前配对 UI 在 mobile.html |
| `install/` | 独立应用 Codex.apk、Antigravity CLI 和本机下载材料。桥接只提供 Codex.apk 下载 |
| `manifest.webmanifest` / `sw.js` | 浏览器安装元数据和导航失败时的重试页。离线时无法执行 Codex 任务 |
| `icons.cjs`、`icon192.png`、`icon512.png`、`mask512.png` | 网页图标生成脚本与结果。APK 图标另在 android/res/drawable-nodpi/ |
| `check-shared.cjs`、`test-lifecycle.cjs`、`project-test.cjs` | 连通性、生命周期、项目集成测试，具体副作用见测试规范 |
| `node_modules/ws/` | 本地 WebSocket 依赖。根目录目前没有 package.json 或 npm 测试脚本 |

## 3. 环境准备

本机记录为 Node.js 26.15.1、ws 8.18.3、codex-cli 0.180.0。它们是开发基线，其他版本要验证 SQLite 结构和实验性 RPC。脚本按 `$HOME/chrome-chat` 编写，Android 和桥接层都使用固定回环地址。

新环境需先在 Termux 安装并配置可工作的 Codex CLI，完成登录和一次普通对话，让 Codex 自行初始化数据库。确认有 Node、npm、curl、flock、setsid、nohup 和 termux-open-url。以下检查不会打印授权值。

```sh
cd "$HOME/chrome-chat"
node -v
codex --version
node -e 'require("node:sqlite")'
node -p 'require("ws/package.json").version'
test -r "$HOME/.codex/state_5.sqlite" && test -r "$HOME/.codex/thread_history_1.sqlite" && echo "数据库可读"
```

首次部署文件预览模块时，从根目录执行 `npm ci --prefix preview --ignore-scripts`。依赖版本以 preview/package-lock.json 为准，markdown-it 用于 Markdown 排版，parse5 用于解析 HTML 结构。

只在缺少 ws 的新副本中执行 `npm install --no-save --package-lock=false ws@8.18.3`。若缺少 `current`，可用 `test -e current || touch current` 创建占位文件。桥接启动时会读取它，`cli.sh` 不带参数时也用它作为备用 ID。建议始终显式传入会话 ID。该文件不会随界面切换自动更新。

- 网页启动步骤见 [首页](../README.md)。不要复制其他设备的 `.url`、`.paired` 或 `mobile.sock`。
- 在 Termux 执行 `sh ~/chrome-chat/cli.sh 对话ID` 接入共享会话。当前设备还在 `~/.bashrc` 包装了交互式 codex 命令。换机只复制本目录不会带走该配置。
- 可选开机入口在 `~/.termux/boot/20-codex`，调用 `sh ./start.sh --background`，输出到 `.bootlog`。依赖设备已安装并启用 Termux:Boot。脚本存在不能证明开机触发成功。

## 4. 前端与接口速查

| 前端定位 | 处理的状态 |
| --- | --- |
| `api()`、`poll()`、`render()` | 授权、请求节流、过滤过期响应、渲染消息和队列 |
| `list()`、`showTab()`、`refreshStatuses()` | 分组、置顶、搜索、归档标签、在线状态 |
| `browse()`、`editProject()`、`saveProject()`、`moveChat.onclick` | 目录选择、项目编辑、对话迁移 |
| `chooseEngine()、createChat()`、`changeChat()`、`updateBar()`、`submitMessage()` | 新建、恢复、生命周期、运行中操作、草稿 |
| `levels()`、`saveSettings()`、`applyAppearance()` | 推理强度、设置同步、主题及字号 |

普通操作通过 `POST /` 发送 JSON。请求使用同源 Origin、Authorization 原始令牌以及 X-Mobile 标记。业务失败通常返回 HTTP 400 和 error 字段，授权失败返回 403。写操作显式传目标 ID，避免误操作默认会话。可以复用 `project-test.cjs` 导出的函数获取列表统计，直接 require 不会执行项目集成测试。

```sh
node -e 'require("./project-test.cjs")("read").then(v=>console.log({threads:v.threads.length,projects:v.projects.length}))'
```

| op | 参数与处理 |
| --- | --- |
| `read`、`sidebar` | read 接受 id、rev，返回 projects、threads、threadId、turn、items、queue、rev 等。版本相同时只返回 same 为 true。两个引擎的 sidebar 均返回按 ID 索引的 states 和未归档的 threads 摘要，包含 id、title、stamp（秒）、cwd 和 projectId，不含消息或附件 |
| `new`、`resume`、`rename` | new 可传 projectId，默认主目录。resume 用 id 接回离线会话。rename 用 id 和 text |
| `send`、`steer`、`cancel`、`interrupt` | text、images 组成输入，最多 5 张图。共享空闲时 send 启动新轮，其余在线情况走队列。steer 和 interrupt 带 turnId，cancel 带 qid |
| `permissionRead`、`permissionSet` | 共享对话权限查询和修改。写入需要 id、相同的 confirmId、允许的内置 profile |
| `models`、`settings`、`discard` | 获取模型、提交 model 和 effort、撤销待应用设置 |
| `archives`、`archive`、`unarchive`、`delete` | 恢复归档用 unarchive，重新加载用 resume。删除要求 confirmId 与 id 相等 |
| `folders`、`projectCreate` | dir 相对于主目录。创建时传 name，可选 subfolder。目录选择器隐藏点目录，服务端校验真实路径 |
| `projectRename`、`projectRemove`、`projectMove` | 改名传 projectId 和 name。移除只允许空项目，confirmId 等于 projectId。移动传 id 和目标 projectId，空字符串表示普通对话 |
| `fileList`、`filePreview` | 需要明确的对话 id 和 file 路径。列表默认当前工作目录，预览按类型返回 source、nodes、html 或图片 src |
| `reply` | 传 id、token、action 和可选 answers，由服务端根据待处理项构造应答。read 返回 prompts，rev 含待答项标识 |
| `pairCode` | 从已授权客户端生成验证码。新码覆盖旧码，最多尝试 5 次。独立应用通过单独的 POST /pair 和 X-Pair-Code 兑换令牌 |

### 跨引擎侧边栏

- quickTools 放置文件、网页、刷新与设置。appSettings 集中管理外观、技能、Claude API、当前引擎新对话默认权限和本机服务。打开设置时才查询默认权限，安装与配对仅在浏览器显示。关闭子面板应返回上一层，选中技能时应关闭设置和侧栏。
- 排队消息的 queueSteer 请求只带对话、轮次和队列项 ID。Codex 通过 queue-steer.cjs 读取原始输入，确认删除成功后插入当前轮次。明确拒绝时尝试恢复队列与顺序，断连或超时不自动重发。Claude Code 取出已保存附件与技能，提交给运行进程后移出队列。Antigravity 只将选中项移至队首，不中止任务。


- 展开侧栏时 loadRows 分别请求 Codex 和 Claude 的 sidebar 或 archives，按项目合并、置顶优先、更新时间降序。listGeneration 用于丢弃旧标签和管理操作之前的响应。单侧失败时标记状态未知，另一个引擎仍可操作。
- 列表行携带 provider，状态、选中项、置顶和页面内草稿均按引擎及 ID 区分。兼容原先未带引擎前缀的置顶 ID。归档、恢复、移动和删除必须显式传行所属引擎。当前对话的 data 保留单引擎结构。
- claude.js 的 enterChat 仅读取目标引擎的指定 ID，验证后通过 activateChat 更新界面并恢复独立草稿。草稿只存在页面内存中，刷新会清空。页面标题与侧栏名称始终使用 Codex。
- 聊天页新建沿用当前项目、侧栏新建使用普通对话、项目旁加号使用指定项目。三个入口统一调用 chooseEngine，分别读取两个引擎的 chatDefault。createChat 向所选引擎发送 new，传空 id 和目标 projectId。Claude 未配置时先设置 API，取消不会创建对话。新建成功但读取失败时引导从侧栏打开，避免重复创建。模型菜单只能调整当前引擎的设置。

### 容易遗漏的状态

- `read` 未指定 ID 时从按更新时间排序的已加载共享会话中选择。没有可选会话会返回空 threadId。刚创建的会话可能只存在于 loaded 列表，保留合并逻辑。
- `bridge.cjs` 中的 `project(i)` 将历史项映射为前端数组，与项目管理无关。增加消息类型时同时改 `render()`。版本 rev 涉及历史版本、当前轮、队列 ID、项目和会话摘要，新增展示字段应考虑是否影响刷新。
- `settings.cjs` 在读取时也会同步 `.next-<对话ID>`。有待应用设置时发送可能被拒绝。客户端超时不会撤销已到达后台的操作，重试前先刷新。
- 项目移动会加载离线会话，检查队列和运行状态，再更新 cwd 及 projectId。元数据写入失败会尝试回退 cwd。项目归属不提供文件访问隔离。当前只支持单目录项目。
- 本地存储键 `uiMode`、`uiFont`、`pins`、`folded` 和 `bridge` 分别保存外观、置顶、折叠及授权。清除全部站点数据会丢失配对和偏好。

## 5. 生效、构建和排障

网页修改后在应用里刷新。桥接模块修改后先做语法检查，确认没有正在提交的操作，优先从设置中重启桥接。若必须手动重启，请按以下步骤操作。在 Termux 查看 `ps -ef | grep '[n]ode .*bridge.cjs'`，核对目标 PID 的 `/proc/PID/cwd` 指向本目录。仅对确认过的 Node 桥接进程执行 `kill -TERM PID`，待退出后执行 `sh start.sh --background` 和 `node check-shared.cjs`。不要用全局进程名批量停止 Node 或 Codex。桥接重启会清除未使用的配对码。

**安卓构建**　原生入口是包 local.termux.codexdesk 的 Main Activity。最低 API 26，目标 API 33。WebView 的 CodexDesk/1 标识决定配对入口。准备 Android SDK 33 的 android.jar、aapt、JDK、d8、zip、apksigner 和 Node。发布更新前检查版本号和原签名文件。

```sh
cd "$HOME/chrome-chat/android"
mkdir -p classes ../install
sh build.sh
apksigner verify --verbose ../install/Codex.apk
```

脚本会重写下载目录内的 APK。缺少 signing.p12 时脚本会生成新签名，该签名不能覆盖已安装的旧签名应用。正式更新应先找回原密钥及对应密码文件。网页修改无需执行构建。

| 现象 | 优先检查 |
| --- | --- |
| 浏览器拒绝连接 | 用首页 GET 命令验证 8787，查看 .runlog、socket.log、.bootlog。HEAD 不是当前健康检查方法 |
| 页面可开但 403 | 使用 127.0.0.1 而非其他主机名。执行 open.sh 恢复 Chrome 授权，再给 APK 生成新码 |
| 侧栏显示离线 | 运行 check-shared.cjs，核对目标会话是否被独立终端占用。共享服务用 daemon.sh 探测 |
| 新代码没有生效 | 确认改的是 mobile.html 或运行进程加载的模块。检查启动目录，按代码层次刷新或重启 |
| 升级 Codex 后读取失败 | 对照 bridge.cjs 的数据库文件名、字段与 schema/。用 `codex app-server generate-ts --help` 检查当前生成选项，在临时目录生成后比较。不要手动改写用户数据库 |

## 6. 文件预览

聊天中的本地 Markdown 链接、部分反引号文件名及编辑记录中的文件路径可打开查看器。侧边栏按目录浏览，文件按修改时间排序。点击刷新重新读磁盘，看到的是文件当前内容，历史差异仍看编辑记录。

- 预览相对路径时，若路径以当前工作目录名开头且目录下没有同名条目，允许省略这层重复前缀。例如工作目录为 `~/示例项目` 时，`示例项目/AGENTS.md` 会打开项目根目录下的 `AGENTS.md`。真实同名子目录优先。目录列表、绝对路径和明确指定的 `./`、`~/` 路径保持原有解析方式。
- Markdown 显示标题、列表、表格和代码，支持相对文件链接。图片引用可点开查看，原始 HTML 按文字处理。
- HTML 通过 parse5 过滤，在无脚本权限的 sandbox iframe 中显示静态内容。保留内联样式，禁用脚本、表单提交和外部资源。依赖 JS 的应用需要在实际运行环境中测试。
- 图片支持 PNG、JPEG、WebP、GIF、BMP 和 AVIF，显示效果取决于设备解码能力。SVG 按源码查看。
- 其他可读格式按 UTF-8 源码显示，扩展名列表见 preview/index.cjs 的 kind()。不解析 PDF、Office 或压缩包。
- 预览范围由后端对话 cwd 决定，普通对话可能覆盖 Termux 主目录。`~/` 从 Termux 主目录解析。除全局 `~/.codex/AGENTS.md` 允许按明确路径只读预览外，文件必须位于主目录及对话目录之内。仍拒绝列出 .codex 目录，拒绝其他隐藏路径、符号链接及部分凭据文件名。该过滤不能自动识别所有敏感内容。文本上限 1 MiB，图片上限 8 MiB。
- 仅公开查看器脚本和样式两个固定路径。文件内容通过已授权的 POST 请求获取。修改 HTML 过滤规则时同时检查 iframe 沙箱和 CSP。

## 7. 提问与授权

- 共享连接初始化声明 requiredHumanApproval。查看已加载对话时通过 thread/resume 加入接收请求，已加入的会话复用连接。断线后能否恢复旧请求取决于 app-server 是否重发。
- `prompts.cjs` 为每个连接维护临时请求。支持工具问题、命令、文件变更、当前轮权限和基础 MCP 表单。只展示可用的一次性决定，不提供永久放行。缺少变更详情的文件请求、外部验证及复杂表单需要回原客户端处理。
- `serverRequest/resolved`、轮次结束、会话关闭或连接失效后旧请求不可继续提交。普通工具问题使用原 WebSocket 请求 ID 回复。写入连接成功不代表命令已获后台执行。
- `async-questions.cjs` 读取最新轮次中带 questions 的异步 agentMessage。对话内后续用户消息会覆盖旧问题。提交时运行中使用 turn/steer，已完成且空闲时使用 turn/start。此类回答属于普通对话历史。
- `prompts.js` 和 `prompts.css` 在输入区上方显示卡片。轮询时按 token 复用控件，避免重置草稿。答案不写入 localStorage。切换对话或刷新可能丢失未提交的填写内容。

## 8. 对话标题

普通对话优先保留 Codex 原生标题机制。项目对话创建时先设置带日期时间的名称，确保首轮开始前项目归属已经持久化。网页成功发起 turn/start 后，titles.cjs 用首条消息提取短标题替换占位名。命名失败不改变发送结果。不要把命名失败当作发送失败重试。

列表和归档共用 display()。非占位的手动名称优先，其次取原生 title 的首行，简化 Markdown、提取首句，超过 32 个字符时省略。未发消息时保留占位名。历史占位名仅在展示层回退，不批量改写数据库。形如「新对话 · 12/25 09:30:00」的名称保留给系统使用。

## 9. Codex 权限模式

未归档对话的「⋯」→「对话权限」使用所选行的 provider 和 id 读取及更新权限。提示文案与确认流程跟随目标引擎，操作不切换聊天页。permissions.cjs 从 permissionProfile/list 读取该目录允许的内置模式，使用 thread/settings/update 的 permissions 字段切换，随后用 thread/resume 重新核对。普通模式间切换保留审批策略。完全访问及 YOLO 需要额外确认。

刚创建且尚未落盘的普通对话无法直接通过 thread/resume 查询。rpc.cjs 暂存 thread/start 的权限摘要，监听 thread/settings/updated 更新。显式切换时先用临时标题持久化空对话。服务重启后若无法查询空对话，请发送第一条消息再查看。权限模式只描述 Codex 的任务沙箱，文件预览等桥接层功能仍遵循自身访问校验。

### 新对话默认值与 YOLO

- `chatDefault` 读取本机 .chat-default。`setChatDefault` 要求 profile 与 confirmId 取相同的 yolo 或 native。缺少文件时使用原生默认值。该设备选项不应随源码分发。
- 普通和项目新建均通过 permissions.start。启用时检查目录允许的模式，组合 :danger-full-access 与 approvalPolicy=never，并核对返回值。不改动已加载对话、恢复入口或全局 CLI 配置。
- `permissionSet` 可对单条会话选择 yolo。退出时改回 on-request。仅在沙箱为 dangerFullAccess 且审批为 never 时显示 YOLO。该选项不替代 Android 授权、外部工具确认、用户提问或受管理环境的限制。

## Claude Code 接入

- mobile.html 复用消息、项目、侧栏、权限、图片、队列、模型和预览组件。claude.js 负责新建时选择引擎、打开会话和配置 API，claude.css 补充这些控件的外观。切换用 epoch 作废旧轮询，客户端只记录最近引擎，不建立会话配对或复制历史。
- 所有操作沿用桥接的同源与授权检查。Claude 使用 POST / 的 op=claude 和嵌套 claude 请求对象，内部 op 与共用页面接口一致。ccConfig 和 ccSave 按 backend 管理 anthropic 与 openai 配置，只返回 backend、url、model 和 configured。new 始终采用 anthropic 配置，默认 DeepSeek。models 合并两组模型，选项按 backend 和 model 区分。settings 切换接口时更新会话的 backend 与 url，保留 CLI session、工作目录和权限。普通发送使用会话设置，排队时保存不含密钥的接口、地址、模型和强度，执行时重新读取对应密钥并校验地址。项目列表及增删改、目录选择、配对仍共用原服务。移除项目前检查两个引擎及归档。Claude 的权限与默认值独立设置。配置未指定 defaultMode 时新对话使用 yolo。显式关闭后使用 native，对应按需审批 ask。只在创建时读取默认权限，已有会话保留各自的 profile。
- claude.cjs 维护历史、队列和请求卡片。私有目录 ~/.local/share/claude-ds/mobile 下的 .config 与 .config.openai 分别存放 Anthropic 和 OpenAI 明文配置（600），默认权限共用 .config，sessions 存放对话，state 存放每条对话的 CLI 状态。初次未配置时可使用终端保存的 DeepSeek 密钥。不要分享这些文件。切换地址需新密钥，旧会话只能在原地址续聊。删除仅清理指定 Claude 记录和 CLI 状态，不删除工作文件。
- claude-run.cjs 依赖本机 ~/.local/share/claude-ds/start.cjs 导出的 gateway、package/claude（官方 ARM64 2.1.358）和 proot-distro 的 claude-ds Debian 容器。每轮起独立进程组和带随机口令的 127.0.0.1 临时网关。挂载项目到 /work，按会话绑定配置目录。CLI 双向 stream-json 传输消息、图片、审批及提问；固定会话标识配合 --resume，移动项目不改变容器内路径。终端既有独立启动命令保持原配置。OpenAI 路径由 claude-openai.cjs 在同一层实现独立网关，将 Messages 转换为 HTTPS 请求。官方 GPT-5 及以上和部分 o 系列走 Responses（store=false），其他模型及第三方服务走 Chat Completions。它用 Bearer 认证，处理文本、图片、工具调用与工具结果、非流式和 SSE 输出，不转发原始服务商错误。count_tokens 仅按字节数估算，不能用于计费。GPT-6 系列透传推理强度，部分 GPT-5 和 o 系列最高映射为 high。
- claude-models.cjs 仅用已有官方密钥请求 GET /v1/models，禁止重定向。ccModels 和 models 共用内存缓存，正常 5 分钟、失败 15 秒，refresh=true 强制刷新。未配置或查询失败时使用备用模型，保留已保存的自定义名称。第三方接口不做自动发现。
- 仅重启桥接时，两个引擎的任务及队列继续运行，Claude 的提问和审批留在引擎后台。若修改引擎后台加载的模块，应等两个引擎的任务、审批与队列处理完再重载后台。后台本身退出会中断当前轮并丢失待处理的请求卡片。已保存的历史与队列留在本机，重连后先核对状态，再决定是否继续队列。无需更新 APK。
- 队列非空且没有运行任务时，read 返回 queuePaused。queueResume 与 queueClear 均需传当前队首 qid，过期操作被拒绝。只有成功完成一轮才自动启动下一条。多选问题由 prompts.js 将选项与补充文字用逗号和空格连接，reply 沿用按问题编号提交字符串的格式。
- 会话首次启动分配固定 session。首轮异常结束和下次启动时检查绑定目录下 projects/-work/ 对应的非空 JSONL，存在则用 --resume，缺失时提示并保留本地可见历史，不自动重发旧命令。claude-supervisor.cjs 通过 IPC 监测引擎后台，在断连或停止时终止本轮进程组，1.8 秒后强制清理残留进程。诊断仅匹配状态码、CLI 错误与最后 4096 字符的标准错误，界面只展示预设提示。
- 列表首次读取时建立内存摘要，完整记录只缓存活动会话和最多四个空闲会话。images 按对话和摘要单独保存图片，旧内嵌格式下次保存自动转换。撤回和清空后清理未引用图片。备份与迁移需一起保留 sessions、images 和 state。

### Android 网页入口

Codex 1.3 的 WebView 增加 WebTabs/1 标识。mobile.html 用普通链接承载 HTTP 和 HTTPS 网址。Main.java 只将聊天主页中用户点击的主框架网页导航交给支持 Custom Tabs 的浏览器，优先默认浏览器。通过 SESSION 空 Binder 请求自定义标签页。无兼容浏览器时交给系统。禁止在聊天 WebView 中载入外部站点，不向浏览器传递桥接授权信息。静态文件预览仍使用原沙箱。

### Claude Code 分级预设

- claude-tiers.cjs 按官方地址和 backend 定义两套固定映射。models 返回 tiered、主模型名、标签和说明；settings 用 backend + model + tiered 区分同名主模型和预设，未指定 tiered 按单模型处理。会话及队列保存该标记，不保存密钥。
- claude-run.cjs 写入各档环境变量，所有非只读会话增加 Agent，子代理工具审批仍进入原请求通道；不把子代理的文本流混入主回复。OpenAI 和分级 DeepSeek 网关从预设中解析模型，未知名称回到主模型。claude-deepseek.cjs 直接走官方 Messages，count_tokens 为字节估算，单模型 DeepSeek 仍用外部网关。

### 子 Agent 管理

- agents.cjs 将当前线程的 Codex collabAgentToolCall 和 subAgentActivity 按子线程 ID 合并。Claude 的 Agent / Task 工具用调用 ID 关联，步骤第七项保存可选元数据。parent_tool_use_id 引用的进度单独记录，旧步骤可降级显示。read 新增 agents 数组，Claude 另有 agentReadOnly 标记。
- 聊天页右上角的 agentOpen 是子任务唯一入口，agents.js 和 agents.css 提供统一面板，沿用 read 轮询。操作锁定 provider 和 threadId，使用 send 或带当前 turnId 的 steer 向主 Agent 提交文字请求。禁止用主线程 interrupt 代替子任务控制。运行状态以实际事件为准。无子任务事件时不生成虚拟任务。子任务输入与主聊天草稿相互独立。

### 技能与命令

skills.js 通过当前引擎的 skills 操作读取候选，隐藏偏好按引擎和对话保存在浏览器。skills.cjs 仅向网页返回元数据；Codex 发送时用 skills/list 重新解析名称，加入原生 skill 输入；Claude 启动和插入时从已挂载目录解析文件并提示 Read，保留原始历史文字。

Codex 仅对本对话 subAgentActivity 明确关联的子线程读取最新轮次、最后一条助手回复，补齐进度和结果。单独的协作接收方不作为读取子线程的依据。

### 语音消息与本机转写

Android 1.5 通过 NativeMic/1 标识原生录音能力。Main.java 仅向本机主页顶层窗口传递 WebMessagePort，接收带编号的 start 和 stop。授权后通过 AudioRecord 的 MIC 源采集单声道 PCM，每约 100 毫秒传递一次采样率和 Base64 数据。最多 60 秒，页面导航、暂停或退出时停止录音。网页忽略旧编号的数据，启动失败时保留错误提示并允许重试。

Chrome 和 1.4 通过 getUserMedia 请求默认麦克风，NotReadableError 时延迟重试一次，再用 AudioWorklet 或 ScriptProcessor 采集。voice.js 按实际采样率转换，在内存中封装成 24 kHz、16 位 WAV。Codex 录音前由 voiceCheck 查询在线共享线程及模型 audio 输入能力，检查失败时仅提供转文字选项，发送前复核引擎、对话、epoch 和模型。send 只带音频数据 URL 与路由信息，voice.cjs 校验格式及 0.25 至 60 秒长度，随后以原生 audio 项调用 turn/start、thread/queue/add 或 turn/steer。历史中可用的内嵌 WAV 通过 audio 控件播放。禁止将音频写入日志。Android 1.4 通过 Voice/1 标识录音能力，仅为本机主页的单项音频采集请求申请 RECORD_AUDIO。

三个引擎的「转文字发送」都通过已认证的公共 voiceText 接口提交 WAV，不经过 Claude 路由。voice.cjs 校验后通过标准输入把 PCM 传给 voice-transcribe.py，优先调用 .voice/sense/recognize，运行失败或未安装时才使用已有 Vosk。一次仅处理一条录音，桥接超时 60 秒，不保存录音文件。接口只返回识别文本。页面复核对话、引擎、epoch 和可见状态后用 send 或 steer 提交纯文字。插入绑定录音开始时的 turnId，转写结束后再核对一次。后端明确拒绝过期轮次时保留录音，不自动改发。连接超时或发送结果不明时保留录音，手动重发前确认重复风险。取消会丢弃结果，本机识别可能继续到完成或超时。识别失败不会改发原音。

### Antigravity

- bridge.cjs 用 op=antigravity 和同名嵌套请求经 engine-host.cjs 路由到 antigravity.cjs，共用 claude.cjs 的本机会话管理，不使用 Claude 网关或密钥。记录独立保存在 ~/.local/share/antigravity-mobile，普通工作目录 ~/Antigravity。项目移除需检查三个引擎。
- 原生 Termux 启动 agy，优先项目 install/agy-1.6.4/agy，再查 ~/.local/bin 和 PATH。每轮由 supervisor 管理进程组，文字轮次通过 stdin 传 user，stream-json 解析 init/step_update/result。按 conversation_id 恢复，不使用全局最近会话；仅显式选择 YOLO 才跳过审批。技能读取项目 .agents/skills、.agent/skills 和用户的 .gemini/config/skills、.agents/skills。

- 原音和图片由 antigravity.cjs 路由到 agy-media.cjs。voiceCheck 检查 CLI 和模型，send 校验 WAV、对话模型以及纯音频输入。附件使用已有的私有 images 目录保存，历史与队列返回 audio 或 src，排队保存发送时的模型和强度。
- agy acp 通过 initialize 核实音频能力，用 session/new 或 session/load 绑定原会话，忽略历史回放。已指定模型和强度通过 session/set_config_option 应用。agy models 中的组合 ID 可能被 ACP 返回为基础模型和独立的 thought_level。核对二者时优先保留用户显式选择的推理强度。session/prompt 传入 audio/wav 原始内容和复述要求，或图文内容块。拒绝不能满足的权限请求，失败不自动改发转写，不创建替代会话。

### 引擎后台与桥接进程交接

`engine-client.cjs` 通过 HTTP over Unix socket 访问 `~/.local/share/phone-agent/engine.sock`。目录权限 700，套接字权限 600。连接时遇到 ENOENT 或 ECONNREFUSED 才尝试启动后台，启动器通过 `flock` 独占同目录的 `engine.lock`，避免并发创建多个后台。请求发出后若断连或超时，先刷新核对任务状态，不自动重发。不要手工删除运行中的锁文件或套接字。

若需更新已加载的引擎后台代码，先核对 `engine-host.cjs` 进程的 PID、启动参数、套接字和工作目录，确认两引擎都空闲后仅向该进程发送 TERM。下一次引擎请求会按需启动新版后台。修改 `engine-client.cjs` 则重载桥接。

已配对页面使用顶层 bridgeStatus 获取实例 ID 和活动任务数。persistent=true 表示 Claude Code 和 Antigravity 由独立后台托管，bridgeRestart 仅通过 confirmId 确认桥接实例，不要求打断任务。首次从未提供该标志的旧版升级前，应先等旧版任务和队列结束。仅在没有其他在途 API 请求时接受。bridge-restart.cjs 通过 Node IPC 把本机监听句柄传给同一入口的新进程，确认监听后才关闭旧桥接。新桥接重新连接原有的引擎后台。接口不接受外部路径、PID 或命令。


### SenseVoice 离线识别

setup-voice.sh 校验固定版本的 sherpa-onnx Android ARM64 运行库、C 接口头文件和 SenseVoice 2024-07-17 标准 INT8 模型，编译 voice-sense.c。在临时目录通过 test-sense.py 后原子替换 .voice/sense 软链接。Python 每次转写启动独立进程，模型更新无需重载桥接。默认安装不删除旧模型。

voice-sense.c 读取 24 kHz 单声道有符号 16 位小端 PCM，拒绝静音，长于 25 秒的录音在 15 至 22 秒之间寻找低能量切点。各段两端补静音，交由 sherpa-onnx 重采样和识别，自动判断语言并开启数字与标点处理。连续讲话可能在切点处出现错漏。识别器超时 45 秒，回退时仍受桥接总超时约束。禁止记录录音、转写结果或将其发送给外部转写服务。

共享技能：仅 ~/.phone-agent/skills 显式共享；只有 Codex 请求 skills/list。Claude 和 Antigravity 各自发现原生目录，执行队列前重新校验技能路径。Claude 按需复制外部技能到会话挂载，结束后清理，单包最多 500 项、16 MiB。

### 跨项目共享规则

- Codex 直接读取 `~/.codex/AGENTS.md`。Antigravity 使用 `~/.gemini/config/AGENTS.md` 到同一文件的相对符号链接。迁移设备时若目标处已有规则，请先合并，避免覆盖。
- 手机 Claude Code 的 claude-run.cjs 与本机终端的 ~/.local/share/claude-ds/start.cjs 在启动 PRoot 时单独绑定这份普通文件至 /opt/phone-agent-rules.md，通过 --append-system-prompt-file 加入系统提示。无需挂载整个 .codex 目录。终端启动脚本位于仓库外，重新安装后需检查该设置。
- 规则只描述用户偏好，不改变权限、工具集合或媒体支持。转写后只收到文字的引擎无法据此听取原音。
