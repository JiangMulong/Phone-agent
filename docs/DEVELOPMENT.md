# 开发指南

[项目首页](../README.md) · [开发规范与测试](CONTRIBUTING.md) · [Agent 注意事项](../AGENTS.md)

## 1. 从一次请求理解架构

```text
Android WebView / Chrome
    │ GET / 加载 mobile.html，POST / 提交操作
    ▼
127.0.0.1:8787  bridge.cjs ─── 只读 SQLite ─── ~/.codex/
    │
    └── rpc.cjs ─── WebSocket over mobile.sock ─── codex app-server
                                                       ▲
                                      Termux CLI --remote
```

- `daemon.sh` 用 `flock` 串行启动，先通过 `shared.cjs` 短连接探测 `thread/loaded/list`。需要时从主目录启动共享服务。
- `start.sh` 先确保共享服务可用，再通过 HTTP 探测桥接服务。运行中的 Node 不会因再次执行脚本而重载代码。
- `rpc.cjs` 懒加载长连接，执行 `initialize` 和 `initialized`，按请求 ID 分发结果。断线后下次调用重新连接。服务端提问和审批由 prompts.cjs 按连接维护，详情见第 7 节。
- `bridge.cjs` 每次 GET 都从磁盘读网页。POST 由 `api()` 路由。列表和历史主要读 SQLite，运行状态及写操作走 Codex RPC。Chrome 和 APK 能看到相同对话，但各自决定当前选择。
- `mobile.html` 在页面可见时约每 1.3 秒轮询，侧边栏打开时每 2 秒查状态，底栏每 0.5 秒刷新计时。它没有直接订阅 Codex 事件。

## 2. 目录与职责

| 路径 | 用途 |
| --- | --- |
| `preview/` | index.cjs 处理文件访问与解析，viewer.js 和 viewer.css 提供查看器，test.cjs 做本地回归测试 |
| `mobile.html` | 主页面、内联 CSS 和脚本。查找函数名定位，见下节 |
| `bridge.cjs` | 本地 HTTP、配对、参数校验、SQL 查询、消息格式转换和 RPC 分派 |
| `rpc.cjs` / `shared.cjs` | 应用长连接 / 启动探测用短连接 |
| `titles.cjs` | 普通与归档列表标题、时间占位名、首轮命名与手动重命名串行处理 |
| `projects.cjs` | 项目列表、目录浏览、创建、改名、移除和移动对话 |
| `lifecycle.cjs` | 归档列表、归档、恢复、永久删除和并发保护 |
| `settings.cjs` | 模型分页、推理强度校验、按对话串行应用设置 |
| `status.cjs` / `sidebar.cjs` | 独立 CLI 写锁检测、打断 / 多会话状态分类及队列数量 |
| `start.sh` / `daemon.sh` / `open.sh` / `cli.sh` | 启动入口、共享服务、授权浏览器、按 ID 接入终端 |
| `schema/` | Codex 协议生成快照。查方法看 ClientRequest.ts，查参数看 v2/，运行时不编译这些文件 |
| `android/` | Main.java、AndroidManifest.xml、res/、build.sh、SDK 和本机构建产物。当前配对 UI 在 mobile.html |
| `install/` | 桥接服务提供下载的 Codex.apk、Termux-Boot.apk、Termux-API.apk 及下载校验材料 |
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

网页修改后在应用里刷新。后端 JS 修改后先做语法检查，确认没有正在提交的操作。在 Termux 查看 `ps -ef | grep '[n]ode .*bridge.cjs'`，核对目标 PID 的 `/proc/PID/cwd` 指向本目录。仅对确认过的 Node 桥接进程执行 `kill -TERM PID`，待退出后执行 `sh start.sh --background` 和 `node check-shared.cjs`。不要用全局进程名批量停止 Node 或 Codex。桥接重启会清除未使用的配对码。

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

- Markdown 显示标题、列表、表格和代码，支持相对文件链接。图片引用可点开查看，原始 HTML 按文字处理。
- HTML 通过 parse5 过滤，在无脚本权限的 sandbox iframe 中显示静态内容。保留内联样式，禁用脚本、表单提交和外部资源。依赖 JS 的应用需要在实际运行环境中测试。
- 图片支持 PNG、JPEG、WebP、GIF、BMP 和 AVIF，显示效果取决于设备解码能力。SVG 按源码查看。
- 其他可读格式按 UTF-8 源码显示，扩展名列表见 preview/index.cjs 的 kind()。不解析 PDF、Office 或压缩包。
- 预览范围由后端对话 cwd 决定，普通对话可能覆盖 Termux 主目录。真实路径必须位于主目录及对话目录之内。拒绝隐藏路径、符号链接及部分凭据文件名。该过滤不能自动识别所有敏感内容。文本上限 1 MiB，图片上限 8 MiB。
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
- 所有操作沿用桥接的同源与授权检查。Claude 使用 POST / 的 op=claude 和嵌套 claude 请求对象，内部 op 与共用页面接口一致。ccConfig、ccSave 读取及写入 url、model、key，只返回地址、模型与 configured 标志。项目列表及增删改、目录选择、配对仍共用原服务。移除项目前检查两个引擎及归档。Claude 的权限与默认值独立设置。配置未指定 defaultMode 时新对话使用 yolo。显式关闭后使用 native，对应按需审批 ask。只在创建时读取默认权限，已有会话保留各自的 profile。
- claude.cjs 维护历史、队列和请求卡片。私有目录 ~/.local/share/claude-ds/mobile 下的 .config 存放明文配置（600），sessions 存放对话，state 存放每条对话的 CLI 状态。初次未配置时可使用终端保存的 DeepSeek 密钥。不要分享这些文件。切换地址需新密钥，旧会话只能在原地址续聊。删除仅清理指定 Claude 记录和 CLI 状态，不删除工作文件。
- claude-run.cjs 依赖本机 ~/.local/share/claude-ds/start.cjs 导出的 gateway、package/claude（官方 ARM64 2.1.358）和 proot-distro 的 claude-ds Debian 容器。每轮起独立进程组和带随机口令的 127.0.0.1 临时网关。挂载项目到 /work，按会话绑定配置目录。CLI 双向 stream-json 传输消息、图片、审批及提问；固定会话标识配合 --resume，移动项目不改变容器内路径。终端既有独立启动命令保持原配置。此接口不转换 OpenAI 协议。
- 改动桥接需按上文核对进程并重启。重启前先结束 Claude 运行任务，重启不恢复活动进程和等待审批，历史与已保存队列留在本机。无需更新 APK。
- 队列非空且没有运行任务时，read 返回 queuePaused。queueResume 与 queueClear 均需传当前队首 qid，过期操作被拒绝。只有成功完成一轮才自动启动下一条。多选问题由 prompts.js 将选项与补充文字用逗号和空格连接，reply 沿用按问题编号提交字符串的格式。
- 会话首次启动分配固定 session。首轮异常结束和下次启动时检查绑定目录下 projects/-work/ 对应的非空 JSONL，存在则用 --resume，缺失时提示并保留本地可见历史，不自动重发旧命令。claude-supervisor.cjs 通过 IPC 监测桥接，在断连或停止时终止本轮进程组，1.8 秒后强制清理残留进程。诊断仅匹配状态码、CLI 错误与最后 4096 字符的标准错误，界面只展示预设提示。
- 列表首次读取时建立内存摘要，完整记录只缓存活动会话和最多四个空闲会话。images 按对话和摘要单独保存图片，旧内嵌格式下次保存自动转换。撤回和清空后清理未引用图片。备份与迁移需一起保留 sessions、images 和 state。
