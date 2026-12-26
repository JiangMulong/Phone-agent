# 开发指南

[项目首页](../README.md) · [开发规范与测试](CONTRIBUTING.md) · [Agent 注意事项](../AGENTS.md)

[请求链路](#从一次请求理解架构) · [环境准备](#环境准备) · [接口速查](#前端与接口速查) · [功能专题](#功能专题) · [引擎适配](#引擎适配) · [生效与重载](#生效与重载) · [Android 构建](#android-外壳与构建) · [排障](#常见故障)

## 从一次请求理解架构

```text
Android WebView / Chrome
    │ GET / 加载 mobile.html，POST / 提交操作
    ▼
127.0.0.1:8787  bridge.cjs → engine-router.cjs
    ├── codex.cjs → 只读 SQLite / rpc.cjs → codex app-server
    └── engine-client.cjs → engine.sock → engine-host.cjs
                                           ├── claude.cjs → claude-run.cjs
                                           └── antigravity.cjs → agy / agy acp
                                      两个 CLI 共用 cli-session.cjs
```

- `daemon.sh` 用 `flock` 串行启动，先通过 `shared.cjs` 短连接探测 `thread/loaded/list`。需要时从主目录启动共享服务。
- `start.sh` 先确保共享服务可用，再通过 HTTP 探测桥接服务。运行中的 Node 不会因再次执行脚本而重载代码。
- 桥接按需启动独立常驻的 Node 后台 `engine-host.cjs`，通过私有 Unix socket 转发 Claude Code 和 Antigravity 请求。后台分别维护两个引擎的会话、活动任务和队列。CLI 仍按轮启动，两个引擎的凭据和历史各自保存。
- `rpc.cjs` 懒加载长连接，执行 `initialize` 和 `initialized`，按请求 ID 分发结果。断线后下次调用重新连接。服务端提问和审批由 prompts.cjs 按连接维护，详情见[提问与授权](#提问与授权)。
- `bridge.cjs` 每次 GET 都从磁盘读网页。POST 先处理配对、服务管理和本机转写，其余请求由 `engine-router.cjs` 分派。首次调用 Codex 适配器才打开 SQLite。Chrome 和 APK 能看到相同对话，但各自决定当前选择。
- `mobile.html` 使用单次定时器调度，聊天忙时约 1.3 秒，空闲逐步延长到 15 秒；展开的非归档侧栏忙时约 2 秒，空闲最长 16 秒。聊天读取失败或侧栏三引擎全部失败时分别退避，最长 30 秒。隐藏暂停，恢复可见、网络恢复及主动操作触发刷新；在途读取后的刷新合并执行。底栏 0.5 秒计时只更新本地界面。
- `attachment-policy.js` 同时供网页和 Node 使用。变更附件接口约定时递增 `revision`；`serviceStatus` 对比网页和进程加载时的 `bridgeAttachments`、`engineAttachments`，不是磁盘源码版本检测。数量、普通文件原始字节、图片最长边、编码附件预算、完整 JSON 上限及续聊阈值各自独立。更新后等任务空闲，重启桥接和引擎后台，再刷新网页。

## 统一附件管理

[附件管理实现和验证](features/attachments.md) 覆盖附件索引、三引擎枚举、原始副本访问、清理确认和缓存失效。网页在现有鉴权 POST 上使用顶层 `attachments`，各引擎保留原存储。附件接口版本为 2。

## 普通会话文件

`mobile.html` 的「＋」直接打开多选文件框，按 MIME 类型分流，类型缺失或为 application/octet-stream 时用常见图片扩展名判断。普通文件草稿只持有 File，发送时编码成 `documents: [{name,base64}]`，使用 `sendFiles` / `steerFiles`（旧后台应拒绝，不可悄悄只发文字）。`chat-files.cjs` 校验后端限制并在引擎私有目录按会话、随机批次、序号保存；客户端不能指定路径。Codex 使用 phone-agent/codex-documents，两个 CLI 使用各自的 state，Claude 通过已有的 `/root/mobile-state` 映射访问。历史展示和续聊摘录隐藏生成的路径，原生上下文仍可能包含路径。Android 1.9 的 `ChatFiles/1` 标志启用通用文档选择，不需要存储权限。变更需要重载桥接和引擎后台、刷新网页；APK 需重新构建更新。

## 目录与职责

| 路径 | 用途 |
| --- | --- |
| `preview/` | index.cjs 处理文件访问与解析，viewer.js 和 viewer.css 提供查看器，test.cjs 做本地回归测试 |
| `mobile.html` | 主页面、内联 CSS 和脚本。查找函数名定位，见[前端与接口速查](#前端与接口速查) |
| `messages.js` | 公共提交、发送确认、临时消息同步和复制、分支操作入口 |
| `bridge.cjs` | 本地 HTTP、配对、服务控制和本机转写 |
| `engine-router.cjs` | 适配请求格式、按引擎路由、分支来源校验和跨引擎项目移除检查 |
| `codex.cjs` | Codex 原生历史、消息转换、文件引用、分支和 RPC 调用 |
| `cli-session.cjs` | 两个 CLI 共用的会话、队列、附件、状态保存和恢复 |
| `claude.cjs` / `antigravity.cjs` | 各引擎的启动配置、模型选择、事件和特有操作 |
| `agent-rules.cjs` / `setup-claude-rules.cjs` | 统一规则管理器和 Termux Claude DS 启动器接入脚本 |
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
| `package.json`、`package-lock.json` | ws 为运行依赖，jsdom 为三个引擎共用的界面测试依赖 |

## 环境准备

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

在新副本根目录执行 `npm ci --include=dev --ignore-scripts`，仅运行应用可改用 `--omit=dev`。已有运行中的项目补装依赖时用 `npm install --include=dev --ignore-scripts`，避免 npm ci 清空现有 node_modules。若缺少 `current`，可用 `test -e current || touch current` 创建占位文件。桥接启动时会读取它，`cli.sh` 不带参数时也用它作为备用 ID。建议始终显式传入会话 ID。该文件不会随界面切换自动更新。

- 网页启动步骤见 [首页](../README.md)。不要复制其他设备的 `.url`、`.paired` 或 `mobile.sock`。
- 在 Termux 执行 `sh ~/chrome-chat/cli.sh 对话ID` 接入共享会话。当前设备还在 `~/.bashrc` 包装了交互式 codex 命令。换机只复制本目录不会带走该配置。
- 可选开机入口在 `~/.termux/boot/20-codex`，调用 `sh ./start.sh --background`，输出到 `.bootlog`。依赖设备已安装并启用 Termux:Boot。脚本存在不能证明开机触发成功。

## 前端与接口速查

| 前端定位 | 处理的状态 |
| --- | --- |
| `api()`、`poll()`、`render()` | 授权、请求节流、过滤过期响应、渲染消息和队列 |
| `list()`、`showTab()`、`refreshStatuses()` | 分组、置顶、搜索、归档标签、在线状态 |
| `browse()`、`editProject()`、`saveProject()`、`moveChat.onclick` | 目录选择、项目编辑、对话迁移 |
| `chooseEngine()`、`createChat()`、`changeChat()`、`updateBar()`、`submitMessage()` | 新建、恢复、生命周期、运行中操作、草稿 |
| `levels()`、`saveSettings()`、`applyAppearance()` | 推理强度、设置同步、主题及字号 |

普通操作通过 `POST /` 发送 JSON。请求使用同源 Origin、Authorization 原始令牌以及 X-Mobile 标记。业务失败通常返回 HTTP 400 和 error 字段，授权失败返回 403。写操作显式传目标 ID，避免误操作默认会话。可以复用 `project-test.cjs` 导出的函数获取列表统计，直接 require 不会执行项目集成测试。

```sh
node -e 'require("./project-test.cjs")("read").then(v=>console.log({threads:v.threads.length,projects:v.projects.length}))'
```

| op | 参数与处理 |
| --- | --- |
| `read`、`sidebar` | read 接受 id、rev，返回 projects、threads、threadId、turn、items、queue、rev 等。版本相同时只返回 same 为 true。三个引擎的 sidebar 均返回按 ID 索引的 states 和未归档的 threads 摘要，包含 id、title、stamp（秒）、created（秒）、cwd 和 projectId，不含消息或附件 |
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

### 项目列表可用性

`projects.cjs` 的 display 只用于展示。桥接与 CLI 后台各自在内存保留一份最近成功的项目列表，常规轮询 5 秒内复用。发起刷新最多等 200 毫秒，超时后保留在途请求，后续读取可直接取缓存。失败或仍在刷新时 read 返回 projectsStale，状态计入 rev。缺少名称的项目对话仍保留原 projectId。新建到指定项目、移动到项目及项目管理直接调用 list 重新校验。启动脚本和桥接交接的 Codex 检查保持不变。

### 跨引擎侧边栏

- 侧栏列表每行只显示引擎图标、单行标题、置顶 ★ 和状态指示（运行类状态为转圈，已离线为断链图标，失败/异常为红点，等待确认/输入为黄点，文字保留给读屏）。holdToManage 将长按和右键映射到 manage()，置顶在管理弹窗中切换。未读蓝点按 localStorage 的 seenStamps（引擎:ID → 上次查看时的 stamp）与 seenSince（功能启用时间）判断，打开或正在查看的对话自动标记已读；转圈相位用 --spin-delay 对齐时钟，避免列表重建时动画跳回起点。顶部 drawerHead 依次放置 appName、newChat（＋）、quickTools 和关闭按钮；quickTools 放置文件、网页、刷新与设置图标。appSettings 集中管理外观、技能、Claude API、当前引擎新对话默认权限和本机服务。打开设置时才查询默认权限，Chrome 与旧 APK 显示安装与配对，1.8 起独立应用改用设置顶部的版本与更新入口，生成配对码按钮仅在浏览器显示。关闭子面板应返回上一层，选中技能时应关闭设置和侧栏。
- 展开侧栏时 loadRows 分别请求三个引擎的 sidebar 或 archives，按项目合并、置顶优先，并按 sortBy（最新时间 / 创建时间 / 按名称）排序。listGeneration 用于丢弃旧标签和管理操作之前的响应。某个引擎请求失败时标记状态未知，其他可用引擎仍可操作。
- 列表行携带 provider，状态、选中项、置顶和页面内草稿均按引擎及 ID 区分。兼容原先未带引擎前缀的置顶 ID。归档、恢复、移动和删除必须显式传行所属引擎。当前对话的 data 保留单引擎结构。
- claude.js 的 enterChat 仅读取目标引擎的指定 ID，验证后通过 activateChat 更新界面并恢复独立草稿。草稿只存在页面内存中，刷新会清空。页面标题与侧栏名称始终使用 Codex。
- 聊天页新建沿用当前项目、侧栏新建使用普通对话、项目旁加号使用指定项目。三个入口统一调用 chooseEngine，分别读取三个引擎的 chatDefault。createChat 向所选引擎发送 new，传空 id 和目标 projectId。Claude 未配置时先设置 API，取消不会创建对话。新建成功但读取失败时引导从侧栏打开，避免重复创建。模型菜单只能调整当前引擎的设置。

### 排队与插入

- 排队消息的 queueSteer 请求只带对话、轮次和队列项 ID。Codex 通过 queue-steer.cjs 读取原始输入，确认删除成功后插入当前轮次。明确拒绝时尝试恢复队列与顺序，断连或超时不自动重发。Claude Code 先保存移出队列后的历史与 insertPending 标记，再写入进程。同步拒绝时尝试恢复原记录，下次成功保存会清除标记。重启时若发现标记，提示交付不确定，不自动重发。Antigravity 只将选中项移至队首，不中止任务。

- CLI 发送与队列操作用浅拷贝准备本次变更，附件和会话写入完成后才发布到缓存。写入失败时尝试清理本次新增的附件和临时文件，已有引用继续保留。已运行进程的输出无法撤回。提交响应丢失时仍需核对历史。

### 容易遗漏的状态

- `read` 未指定 ID 时从按更新时间排序的已加载共享会话中选择。没有可选会话会返回空 threadId。刚创建的会话可能只存在于 loaded 列表，保留合并逻辑。
- `codex.cjs` 中的 `project(i)` 将历史项映射为前端数组，与项目管理无关。增加消息类型时同时改 `render()`。版本 rev 涉及历史版本、当前轮、队列 ID、项目和会话摘要，新增展示字段应考虑是否影响刷新。
- `settings.cjs` 在读取时也会同步 `.next-<对话ID>`。有待应用设置时发送可能被拒绝。客户端超时不会撤销已到达后台的操作，重试前先刷新。
- 项目移动会加载离线会话，检查队列和运行状态，再更新 cwd 及 projectId。元数据写入失败会尝试回退 cwd。项目归属不提供文件访问隔离。当前只支持单目录项目。
- 本地存储键 `uiMode`、`uiFont`、`pins`、`folded`、`sortBy`、`seenStamps`/`seenSince` 和 `bridge` 分别保存外观、置顶、折叠、排序偏好、未读基线及授权。清除全部站点数据会丢失配对和偏好。

## 功能专题

- [消息分支](features/branches.md)　快照截点、原生分叉、首次发送
- [语音消息与本机转写](features/voice.md)　采集、编码、插入、离线识别
- [历史附件和自动续聊](features/media.md)　按需读取、文件归属、容量与续聊

### 长对话与压缩提示

共享连接通过 prompts.cjs 记录 item/started 与 item/completed 的 contextCompaction 事件，按对话和轮次隔离。手动和自动压缩共用这组通知。历史库通常在结束后才写入该条目。桥接中途重新连接若错过开始通知，可能只显示普通运行状态，不能用等待时长推断压缩。read 返回 turn.compactingSince（毫秒）、awaitingOutput 与已收到的连续重试次数。仅有 userMessage 或 contextCompaction 且运行超过 30 秒时提示等待模型回复，审批、输入、压缩、重试与打断优先。优先根据协议枚举和 HTTP 状态分类，必要时在本机匹配错误文本。只返回固定类别和数值，不透传原始诊断。Codex 从 Reconnecting 通知提取进度，失败或中断时只查询该轮的 error_json。此前重试不能证明最终中断的原因。

三个引擎在 `mobile.html` 共用消息增量渲染。每条消息的主节点、操作按钮和分支标记视为一组，`logRows` 记录组尾与当前索引。更新时保留未变组的挂载和音频播放，插入或删除后同步分支按钮使用的索引。工具行按前六项可见字段比较，第七项子 Agent 元数据由独立面板更新。扩展工具行展示字段时同步检查 `sameMessage`。

文字、图片、文件、录音和转写共用 `messages.js` 的 `send`。输入区和录音窗各自负责准备输入，在成功回调中清理草稿或结束录音。超时或断连时提示核对，不自动重发。提交成功和送达不确定时，`pollAfterSend` 取消旧读取并刷新。自动续聊直接读取目标对话。

页面内用临时 ID 和 Map 跟踪待同步记录，临时节点不参与分支索引。三个引擎的 `send` / `sendFiles` 入队时可返回 `queueId`，对应 `read.queue` 每项的首字段。优先按 ID 确认，队列项已被取出时检查历史增长。普通发送、插入和旧后台没有标识时，按文字或无文字附件类型统计历史与队列，计入同内容待同步条数。其他客户端同时发送相同内容时仍可能误判。同步或切换对话后移除临时记录，30 秒未同步则移除并提示核对。记录随页面释放，无需迁移历史。首次上线需重启桥接以提供脚本，两个 CLI 在后台重载后返回队列 ID。

当前对话通过同源 POST 的 `replyStream` 操作订阅回复。请求携带原有 Authorization 头、provider 和 id。桥接在校验后用 NDJSON 发送首段 text、后续 delta 或修正后的完整 text，每 15 秒发送一行 null 保活。断线后重新订阅，由后台补发当前活跃消息。长连接不计入阻止重启的在途操作，关闭时取消上游订阅。旧版本或流不可用时保留 read 轮询。

Codex 的 rpc.cjs 把原生消息事件交给 codex-stream.cjs。Claude Code 和 Antigravity 经 cli-session.cjs 共用累计文本与订阅逻辑，再由 engine-host.cjs 和 engine-client.cjs 通过私有套接字转发。read 的 streamIds 按 items 下标给出消息标识。reply-stream.js 按引擎、对话、轮次与消息对齐临时显示行，每个动画帧最多重绘一次。收到正式记录后由历史渲染接管，临时文字不写入历史或分支。隐藏页面时断开，返回前台重新读快照并订阅。

状态栏的 `tickBar` 每 500 毫秒检查一次。普通运行中仅在秒数变化时写入时钟，空闲且状态未变时跳过写入。等待首条输出、重试、压缩、停止超时和恢复提示由 `barDeadline` 控制更新时间。轮询响应和用户操作仍可立即调用 `updateBar`。

Claude Code 读取主任务的 system/api_retry 事件，Antigravity 依据 ACP 和媒体通道的实际错误分类。三引擎共用 turn.failureKind、retryKind、retryCount、attempt、retryLimit、retryAt 和 resumedAt，时间戳按毫秒计算，缺失的重试数据不推测。前端单独记录本机轮询失败。标题和底栏共用状态详情弹窗，常驻摘要保持单行。

网页通过 interruptedTurn 判断能否继续中断的任务。空输入时点发送会先用 read 核对引擎、会话和轮次，再向原对话发送继续指令，跳过附件超限时的自动续聊。保留普通发送和排队路径，成功提交后屏蔽同一轮的滞后状态。这是基于已有上下文发起新一轮，无法还原已停止的进程。

claude-diagnostic.cjs 在请求层区分上游 HTTP 状态和本地合成的 502。同一请求只上报首次异常，claude.cjs 校验错误码白名单，区分真实上游 httpStatus（含响应中断前的 200）和本机合成 localStatus。turn.gatewayIssue 保存本轮累计次数 count、最近时间 at（毫秒）、kind 和可选 httpStatus，包含共用该网关的并发请求，不能据此确定子任务归属。retryHttpStatus 和 failureHttpStatus 分别用于重试和最终失败。一次重试后清除对应的临时原因，后续明确故障独立判断。不要记录原始错误、响应体、请求地址或请求头。

Claude Code 的 claude-run.cjs 为三个网关接入 claude-limit.cjs。仅对通过鉴权的 POST /v1/messages 按 API 基础地址在引擎后台共享队列。正常无上限，收到 HTTP 429（排除已识别的额度和计费错误）或 rate_limit_exceeded、rate_limit_error 时，将并发减半，最低 1。首次暂停放行 2 秒，同一冷却期合并限流事件，反复触发时加倍至 30 秒。每成功完成 3 个冷却后发出的请求增加 1 个名额并重置退避，最后一次触发后 60 秒解除限制。等待期间断开的请求移出队列，网关不重发请求。OpenAI 兼容接口若在 HTTP 200 正文中报限流，尚未发响应头时本机返回 429，已开始输出时发送流式限流错误。Messages 直通响应保留原文和状态。

状态弹窗 showIssue 读取 turn.modelIssue 或 turn.gatewayIssue。Codex 使用协议枚举和 httpStatusCode，Claude CLI 单独报告的 cliStatus 不推断来源，Antigravity 区分结构化 HTTP 码与 ACP 的 rpcCode。网页桥接状态码独立展示。更改 prompts.cjs、codex.cjs 后重载桥接，Claude 和 Antigravity 适配器变更需空闲时重载引擎后台。

### 对话标题

普通对话优先保留 Codex 原生标题机制。项目对话创建时先设置带日期时间的名称，确保首轮开始前项目归属已经持久化。网页成功发起 turn/start 后，titles.cjs 用首条消息提取短标题替换占位名。命名失败不改变发送结果。不要把命名失败当作发送失败重试。

列表和归档共用 display()。非占位的手动名称优先，其次取原生 title 的首行，简化 Markdown、提取首句，超过 32 个字符时省略。未发消息时保留占位名。历史占位名仅在展示层回退，不批量改写数据库。形如「新对话 · 12/25 09:30:00」的名称保留给系统使用。

### 提问与授权

- 共享连接初始化声明 requiredHumanApproval。查看已加载对话时通过 thread/resume 加入接收请求，已加入的会话复用连接。断线后能否恢复旧请求取决于 app-server 是否重发。
- `prompts.cjs` 为每个连接维护临时请求。支持工具问题、命令、文件变更、当前轮权限和基础 MCP 表单。只展示可用的一次性决定，不提供永久放行。缺少变更详情的文件请求、外部验证及复杂表单需要回原客户端处理。
- `serverRequest/resolved`、轮次结束、会话关闭或连接失效后旧请求不可继续提交。普通工具问题使用原 WebSocket 请求 ID 回复。写入连接成功不代表命令已获后台执行。
- `async-questions.cjs` 读取最新轮次中带 questions 的异步 agentMessage。对话内后续用户消息会覆盖旧问题。提交时运行中使用 turn/steer，已完成且空闲时使用 turn/start。此类回答属于普通对话历史。
- `prompts.js` 和 `prompts.css` 在输入区上方显示卡片。轮询时按 token 复用控件，避免重置草稿。答案不写入 localStorage。切换对话或刷新可能丢失未提交的填写内容。

### 文件预览

项目会话的 `fileList` 返回 `manage`（项目、根目录、当前目录标识）与文件版本 `key`。`fileManage` 的 `file` 参数指定 `action`（mkdir、inspect、move、copy、delete、import、verifyImport）、相对目录、名称和相应列表标识。三引擎均从会话获取可信 cwd 和项目归属，调用 `preview/manage.cjs`。禁止覆盖、链接与路径简写，删除需明确匹配原路径。移动按先复制再删除执行，不是跨目录原子操作。节点或服务实例变化后须重新读取目录。目录操作先 inspect 统计并返回 treeKey，再带回该标识复核。批量操作按条目串行提交，不保证原子性。

部分 Android 文件系统将目录的创建时间报告为变更时间。两者相同时，`preview/manage.cjs` 使用 O_PATH 描述符和随机标识固定目录，避免导入新文件导致原目录校验失效。每个进程最多保留 64 个引用，淘汰后旧列表可能需要刷新。

APK 1.10.1 的 SystemFiles/1 支持固定命令 open-termux-files，通过 ACTION_VIEW 和 com.termux.documents 根 URI 调用系统文档管理器。不接收网页指定的 URI、不申请目录授权。Termux 的根标识为 /data/data/com.termux/files/home，不能假定其提供 findDocumentPath 或重命名能力。网页保留预览和长按多选。

Android 1.10 的 `ProjectImport/1` 使用系统 SAF 单选，默认只复制；聊天附件仍可多选。用户另点删除原件时重新核实项目副本及摘要，通过既有原生端口发送 `finish-import:` 和摘要，不传 URI。原生只允许本次短时授权的本机文档，核验并弹窗确认后复验，再调用系统删除。原件与项目副本无法跨进程原子同步，未确认结果请人工核查。不要在编辑期间同时移动或删除同一文件。

聊天中的本地 Markdown 链接、部分反引号文件名及编辑记录中的文件路径可打开查看器。`fileList` 复用已有文件属性，普通文件 `size` 为字节数、目录为 null。`preview/viewer.js` 在当前目录内筛选和排序，默认按最近修改，名称采用自然排序，大小直接按字节比较，目录始终在前且不递归计量。排序偏好由 fileSort 和 fileDirection 单独保存。点击刷新重新读磁盘，看到的是文件当前内容，历史差异仍看编辑记录。

- 仅聊天链接允许简写。预览相对路径时，若路径以当前工作目录名开头且目录下没有同名条目，允许省略这层重复前缀。例如工作目录为 `~/示例项目` 时，`示例项目/AGENTS.md` 会打开项目根目录下的 `AGENTS.md`。真实同名子目录优先。目录列表、绝对路径和明确指定的 `./`、`~/` 路径保持原有解析方式。
- 目录项、工具编辑记录以及文档内相对链接使用明确路径。查看器绑定打开时的引擎与对话，刷新和返回使用服务端返回的规范路径。Codex 按 ID 检查归档和移动状态，已有记录直接取 cwd，尚未落库的会话才查已加载列表并读取目标。
- Markdown 显示标题、列表、表格和代码，支持相对文件链接。图片引用可点开查看，原始 HTML 按文字处理。
- HTML 通过 parse5 过滤，在无脚本权限的 sandbox iframe 中显示静态内容。保留内联样式，禁用脚本、表单提交和外部资源。依赖 JS 的应用需要在实际运行环境中测试。
- 图片支持 PNG、JPEG、WebP、GIF、BMP 和 AVIF，显示效果取决于设备解码能力。SVG 按源码查看。
- 其他可读格式按 UTF-8 源码显示，扩展名列表见 preview/index.cjs 的 kind()。不解析 PDF、Office 或压缩包。
- 预览范围由后端对话 cwd 决定，普通对话可能覆盖 Termux 主目录。`~/` 从 Termux 主目录解析。除全局 `~/.codex/AGENTS.md` 允许按明确路径只读预览外，文件必须位于主目录及对话目录之内。仍拒绝列出 .codex 目录，拒绝其他隐藏路径、符号链接及部分凭据文件名。该过滤不能自动识别所有敏感内容。文本上限 1 MiB，图片上限 8 MiB。
- 仅公开查看器脚本和样式两个固定路径。文件内容通过已授权的 POST 请求获取。修改 HTML 过滤规则时同时检查 iframe 沙箱和 CSP。

### 子 Agent 管理

- agents.cjs 将当前线程的 Codex collabAgentToolCall 和 subAgentActivity 按子线程 ID 合并。Claude 的 Agent / Task 工具用调用 ID 关联，步骤第七项保存可选元数据。parent_tool_use_id 引用的进度单独记录，旧步骤可降级显示。read 新增 agents 数组，Claude 另有 agentReadOnly 标记。
- 聊天页右上角 chatMore 打开共用操作菜单，菜单项 agentOpen 是子任务入口，agents.js 和 agents.css 提供统一面板，沿用 read 轮询。操作锁定 provider 和 threadId，使用 send 或带当前 turnId 的 steer 向主 Agent 提交文字请求。禁止用主线程 interrupt 代替子任务控制。运行状态以实际事件为准。无子任务事件时不生成虚拟任务。子任务输入与主聊天草稿相互独立。

Codex 仅对本对话 subAgentActivity 明确关联的子线程读取最新轮次、最后一条助手回复，补齐进度和结果。单独的协作接收方不作为读取子线程的依据。

### 技能与命令

skills.js 通过当前引擎的 skills 操作读取候选，隐藏偏好按引擎和对话保存在浏览器。skills.cjs 仅向网页返回元数据；Codex 发送时用 skills/list 重新解析名称，加入原生 skill 输入；Claude 启动和插入时从已挂载目录解析文件并提示 Read，保留原始历史文字。

共享技能：仅 ~/.phone-agent/skills 显式共享；只有 Codex 请求 skills/list。Claude 和 Antigravity 各自发现原生目录，执行队列前重新校验技能路径。Claude 按需复制外部技能到会话挂载，结束后清理，单包最多 500 项、16 MiB。

### 跨项目共享规则

- `agent-rules.cjs` 负责发现、覆盖、字节预算、授权和传递记录。全局目录优先取 CODEX_HOME，默认 ~/.codex。项目从最近的 .git 所在目录到实际 cwd，无仓库时只扫描 cwd。每层 override 替换常规文件，空文件、异常链接和被覆盖的文件在清单中标注。全局限 1 MiB，项目按 Codex 默认合计 32768 字节，截断时保留完整 UTF-8 字符。项目链接不跟随，全局链接仅接受主目录内的 .md 目标。检测文件冲突，不推断任意自然语言规则的语义冲突。
- 手机页面按当前 provider 发送 rulesStatus 或 rulesTrust。桥接和引擎后台只从未归档的对话解析目录，空 id 使用主目录。rulesTrust 需要 action 为 trust 或 revoke，并用 confirmId 校验当前清单 revision。只在配对后的页面返回选中正文，用 textContent 展示。不要记录请求、提示、正文或响应全文。
- 目录及版本绑定的信任摘要、各适配器最近一次交付的摘要、文件数量和时间保存在 ~/.local/share/phone-agent/rules，独立测试可用 PHONE_AGENT_RULE_STATE 指定临时目录。更改内容后旧授权不匹配。不要从项目工作树读取信任标志。撤销只影响后续附加，不会清除历史或限制 CLI 自身的文件访问。
- Codex 继续走 app-server 的原生指令。仅打开规则管理时在目标 cwd 执行 codex debug prompt-input，在内存比对新会话的规则段，不改写对话。定制的 CLI 配置可能改变根目录、文件名和预算。页面不能证明已有会话的模型当前仍保留这些内容。
- Claude Code 按次生成 0600 临时文件，经 PRoot 绑定到 /opt/phone-agent-rules.md，使用 --append-system-prompt-file 加载，结束时清理。只给已确认的项目规则开放这条系统提示路径。手机端收到 CLI init 时记录，Termux 单独启动在成功退出时记录，跳过版本和帮助查询。安装脚本只匹配已知的本地 Claude DS 启动器结构，更新前检查源码及语法。
- Antigravity 在文字、图片和原音提示中附加获准快照，出队时重新检查。手机消息和队列不存附加正文，原生 CLI 历史和模型服务仍可能保留。无需创建或覆盖 ~/.gemini 下的链接，已有配置保持原样。页面记录管道写入，不推定模型遵守规则。转写后只收到文字的引擎无法据此听取原音。

## 引擎适配

适配器统一接受 `api(request)`，其中 request 带 op、目标 id 和操作参数。外部保留原先 Codex 顶层请求和两个 CLI 的同名嵌套请求。分支先由来源适配器读取历史和附件，再由目标适配器写入。只有同引擎且满足原生条件时才尝试原生分支。网页 `engineOptions` 集中声明插入、队列动作、原音探测和接口设置，语音仍需服务端按模型检查。CLI 使用同一个会话运行时，各自传入配置、模型、启动检查、事件和审批处理函数。无需新增进程、依赖或迁移用户历史。

### Codex 权限模式

未归档对话长按 →「对话权限」使用所选行的 provider 和 id 读取及更新权限。提示文案与确认流程跟随目标引擎，操作不切换聊天页。permissions.cjs 从 permissionProfile/list 读取该目录允许的内置模式，使用 thread/settings/update 的 permissions 字段切换，随后用 thread/resume 重新核对。普通模式间切换保留审批策略。完全访问及 YOLO 需要额外确认。

刚创建且尚未落盘的普通对话无法直接通过 thread/resume 查询。rpc.cjs 暂存 thread/start 的权限摘要，监听 thread/settings/updated 更新。显式切换时先用临时标题持久化空对话。服务重启后若无法查询空对话，请发送第一条消息再查看。权限模式只描述 Codex 的任务沙箱，文件预览等桥接层功能仍遵循自身访问校验。

#### 新对话默认值与 YOLO

- `chatDefault` 读取本机 .chat-default。`setChatDefault` 要求 profile 与 confirmId 取相同的 yolo 或 native。缺少文件时使用原生默认值。该设备选项不应随源码分发。
- 普通和项目新建均通过 permissions.start。启用时检查目录允许的模式，组合 :danger-full-access 与 approvalPolicy=never，并核对返回值。不改动已加载对话、恢复入口或全局 CLI 配置。
- `permissionSet` 可对单条会话选择 yolo。退出时改回 on-request。仅在沙箱为 dangerFullAccess 且审批为 never 时显示 YOLO。该选项不替代 Android 授权、外部工具确认、用户提问或受管理环境的限制。

### Claude Code 接入

- mobile.html 复用消息、项目、侧栏、权限、图片、队列、模型和预览组件。claude.js 负责新建时选择引擎、打开会话和配置 API，claude.css 补充这些控件的外观。切换用 epoch 作废旧轮询，客户端只记录最近引擎，不建立会话配对或复制历史。
- 所有操作沿用桥接的同源与授权检查。Claude 使用 POST / 的 op=claude 和嵌套 claude 请求对象，内部 op 与共用页面接口一致。ccConfig 和 ccSave 按 backend 管理 anthropic 与 openai 配置，只返回 backend、url、model 和 configured。new 检测到已配置的官方 OpenAI 时采用全 OpenAI 分级预设主模型和 medium，否则沿用 anthropic 配置。默认权限仍来自原有配置。models 合并两组模型，选项按 backend 和 model 区分。settings 切换接口时更新会话的 backend 与 url，保留 CLI session、工作目录和权限。普通发送使用会话设置，排队时保存不含密钥的接口、地址、模型和强度，执行时重新读取对应密钥并校验地址。项目列表及增删改、目录选择、配对仍共用原服务。移除项目前检查各引擎及归档。Claude 的权限与默认值独立设置。配置未指定 defaultMode 时新对话使用 yolo。显式关闭后使用 native，对应按需审批 ask。只在创建时读取默认权限，已有会话保留各自的 profile。
- cli-session.cjs 维护历史和队列，claude.cjs 处理审批和配置。私有目录 ~/.local/share/claude-ds/mobile 下的 .config 与 .config.openai 分别存放 Anthropic 和 OpenAI 明文配置（600），默认权限共用 .config，sessions 存放对话，state 存放每条对话的 CLI 状态。初次未配置时可使用终端保存的 DeepSeek 密钥。不要分享这些文件。切换地址需新密钥，旧会话只能在原地址续聊。删除仅清理指定 Claude 记录和 CLI 状态，不删除工作文件。
- claude-run.cjs 依赖本机 ~/.local/share/claude-ds/start.cjs 导出的 gateway、package/claude（官方 ARM64 2.1.358）和 proot-distro 的 claude-ds Debian 容器。每轮起独立进程组和带随机口令的 127.0.0.1 临时网关。挂载项目到 /work，按会话绑定配置目录。CLI 双向 stream-json 传输消息、图片、审批及提问；固定会话标识配合 --resume，移动项目不改变容器内路径。终端既有独立启动命令保持原配置。OpenAI 路径由 claude-openai.cjs 在同一层实现独立网关，将 Messages 转换为 HTTPS 请求。官方 GPT-5 及以上和部分 o 系列走 Responses（store=false），其他模型及第三方服务走 Chat Completions。它用 Bearer 认证，处理文本、图片、工具调用与工具结果、非流式和 SSE 输出，不转发原始服务商错误。count_tokens 仅按字节数估算，不能用于计费。GPT-6 系列透传推理强度，部分 GPT-5 和 o 系列最高映射为 high。
- claude-models.cjs 仅用已有官方密钥请求 GET /v1/models，禁止重定向。ccModels 和 models 共用内存缓存，正常 5 分钟、失败 15 秒，refresh=true 强制刷新。未配置或查询失败时使用备用模型，保留已保存的自定义名称。第三方接口不做自动发现。

- 队列非空且没有运行任务时，read 返回 queuePaused。queueResume 与 queueClear 均需传当前队首 qid，过期操作被拒绝。只有成功完成一轮才自动启动下一条。多选问题由 prompts.js 将选项与补充文字用逗号和空格连接，reply 沿用按问题编号提交字符串的格式。
- 会话首次启动分配固定 session。首轮异常结束和下次启动时检查绑定目录下 projects/-work/ 对应的非空 JSONL，存在则用 --resume，缺失时提示并保留本地可见历史，不自动重发旧命令。claude-supervisor.cjs 通过 IPC 监测引擎后台，在断连或停止时终止本轮进程组，1.8 秒后强制清理残留进程。诊断仅匹配状态码、CLI 错误与最后 4096 字符的标准错误，界面只展示预设提示。
- 列表首次读取时建立内存摘要，完整记录只缓存活动会话和最多四个空闲会话。images 按对话和摘要单独保存图片，旧内嵌格式下次保存自动转换。撤回和清空后清理未引用图片。备份与迁移需一起保留 sessions、images 和 state。

#### Claude Code 分级预设

- claude-tiers.cjs 按官方地址和 backend 定义两套固定映射。models 返回 tiered、主模型名、标签和说明；settings 用 backend + model + tiered 区分同名主模型和预设，未指定 tiered 按单模型处理。会话及队列保存该标记，不保存密钥。
- claude-run.cjs 写入各档环境变量，所有非只读会话增加 Agent，子代理工具审批仍进入原请求通道；不把子代理的文本流混入主回复。OpenAI 和分级 DeepSeek 网关从预设中解析模型，未知名称回到主模型。claude-deepseek.cjs 直接走官方 Messages，count_tokens 为字节估算，单模型 DeepSeek 仍用外部网关。

### Antigravity

- bridge.cjs 用 op=antigravity 和同名嵌套请求经 engine-host.cjs 路由到 antigravity.cjs，与 Claude Code 共用 cli-session.cjs，不使用 Claude 网关或密钥。记录独立保存在 ~/.local/share/antigravity-mobile，普通工作目录 ~/Antigravity。项目移除需检查三个引擎。
- 原生 Termux 启动 agy，优先项目 install/agy-1.6.4/agy，再查 ~/.local/bin 和 PATH。每轮由 supervisor 管理进程组，文字轮次通过 stdin 传 user，stream-json 解析 init/step_update/result。按 conversation_id 恢复，不使用全局最近会话；仅显式选择 YOLO 才跳过审批。技能读取项目 .agents/skills、.agent/skills 和用户的 .gemini/config/skills、.agents/skills。

- modelDiscovery 在引擎后台按实例缓存 agy models 结果 5 分钟，并发查询共用一次进程。刷新失败保留上次成功结果，自动重试间隔 15 秒。当前对话的自定义 ID 只加入本次响应。mobile.html 按强度后缀分组，保存时回传所选组合 ID 和 default，避免重复传入 --effort。原有会话显式强度优先。
- 文字 stream-json 的 checkpoint 步骤按序号去重，ACTIVE 触发压缩提示，DONE 写入完成标记，ERROR、FAILED 和打断清除状态。仅收到完成事件时不显示耗时。当前 ACP 没有明确的压缩通知，不从回复文字、用量或计时猜测。
- 文字和 ACP 工具事件统一转为 tool_detail，按步骤标识合并后续更新。同一字段重复上报相同内容时跳过，变化时追加。工具参数、输出和错误完整保存在步骤正文中，不脱敏、不截断。页面以纯文本展示，无详情时不生成空折叠框。文字增量只追加到末尾正在生成的段落，遇到新工具步骤后另起一段。结果回传整轮文字时去除已展示的段落前缀，仅补齐末段。历史记录中的空对象仅在页面隐藏。

- 原音和图片由 antigravity.cjs 路由到 agy-media.cjs。voiceCheck 检查 CLI 和模型，send 校验 WAV、对话模型以及纯音频输入，在排队或提交前压缩为 Opus 并复核原轮次。附件使用已有的私有 images 目录保存，历史与队列返回 audio 或 src，排队保存发送时的模型和强度。
- agy acp 通过 initialize 核实音频能力，用 session/new 或 session/load 绑定原会话，忽略历史回放。已指定模型和强度通过 session/set_config_option 应用。agy models 中的组合 ID 可能被 ACP 返回为基础模型和独立的 thought_level。核对二者时优先保留用户显式选择的推理强度。session/prompt 传入 audio/ogg 原音和复述要求（旧队列仍可传 WAV），或图文内容块。拒绝不能满足的权限请求，失败不自动改发转写，不创建替代会话。

## 生效与重载

按[首页开发入口](../README.md#开发入口)确认改动由哪个进程加载。涉及多层时分别更新，网页刷新前先保存草稿。

### 网页与桥接

网页修改后在应用里刷新。桥接模块修改后先做语法检查，确认没有正在提交的操作，优先从设置中重启桥接。若必须手动重启，请按以下步骤操作。在 Termux 查看 `ps -ef | grep '[n]ode .*bridge.cjs'`，核对目标 PID 的 `/proc/PID/cwd` 指向本目录。仅对确认过的 Node 桥接进程执行 `kill -TERM PID`，待退出后执行 `sh start.sh --background` 和 `node check-shared.cjs`。不要用全局进程名批量停止 Node 或 Codex。桥接重启会清除未使用的配对码。

### 引擎后台与桥接进程交接

`engine-client.cjs` 通过 HTTP over Unix socket 访问 `~/.local/share/phone-agent/engine.sock`。目录权限 700，套接字权限 600。连接时遇到 ENOENT 或 ECONNREFUSED 才尝试启动后台，启动器通过 `flock` 独占同目录的 `engine.lock`，避免并发创建多个后台。请求发出后若断连或超时，先刷新核对任务状态，不自动重发。不要手工删除运行中的锁文件或套接字。

- 仅重启桥接时，两个引擎的任务及队列继续运行，Claude 的提问和审批留在引擎后台。若修改引擎后台加载的模块，应等两个引擎的任务、审批与队列处理完再重载后台。后台本身退出会中断当前轮并丢失待处理的请求卡片。已保存的历史与队列留在本机，重连后先核对状态，再决定是否继续队列。无需更新 APK。

更新引擎模块优先从设置中重启引擎后台。已认证的 serviceStatus 查询 Codex 和引擎状态；engineRestart 只接受当前 engineInstance 作为 confirmId。engine-host 在退出前检查实例、活动任务与在途操作，并阻止新请求；engine-client 等待 flock 释放，启动新版并校验实例已变化。与桥接交接不同，引擎进程先退出再启动，不承诺故障回退。升级旧后台可用 node ~/chrome-chat/upgrade-engine.cjs。

若必须手动重启引擎后台，先核对 `engine-host.cjs` 进程的 PID、启动参数、套接字和工作目录，确认两引擎都空闲后仅向该进程发送 TERM。下一次引擎请求会按需启动新版后台。修改 `engine-client.cjs` 则重载桥接。

已配对页面使用顶层 bridgeStatus 获取实例 ID 和活动任务数。persistent=true 表示 Claude Code 和 Antigravity 由独立后台托管，bridgeRestart 仅通过 confirmId 确认桥接实例，不要求打断任务。首次从未提供该标志的旧版升级前，应先等旧版任务和队列结束。仅在没有其他在途 API 请求时接受。bridge-restart.cjs 通过 Node IPC 把本机监听句柄传给同一入口的新进程，新进程通过 rpc.prepareHandoff 直接连接现有 mobile.sock 并完成 thread/loaded/list，成功后才请求监听句柄，确认监听后才关闭旧桥接。交接检查不调用 daemon.sh，失败或超过交接时限时旧进程继续服务。后台自身崩溃无法靠桥接恢复原轮次。对于共享 Codex 对话，实时 idle 与历史 inProgress 冲突时，侧栏和正文按已打断显示，不写回历史，不自动重发。新桥接重新连接原有的引擎后台。接口不接受外部路径、PID 或命令。

## Android 外壳与构建

### Android 网页入口

Codex 1.3 的 WebView 增加 WebTabs/1 标识。mobile.html 用普通链接承载 HTTP 和 HTTPS 网址。Main.java 只将聊天主页中用户点击的主框架网页导航交给支持 Custom Tabs 的浏览器，优先默认浏览器。通过 SESSION 空 Binder 请求自定义标签页。无兼容浏览器时交给系统。禁止在聊天 WebView 中载入外部站点，不向浏览器传递桥接授权信息。聊天链接与网页入口只放行精确匹配的同源 /Codex.apk 下载地址，带参数或片段的同源地址仍被过滤。静态文件预览仍使用原沙箱。

### 系统界面与更新

**系统状态栏**　APK 1.6 通过 StatusBar/1 声明支持。在本机页面专用消息端口接收 theme:light 或 theme:dark 后，Main 开启顶部延伸并切换半透明底色和图标明暗。顶部偏移以 CSS 像素写入 --system-top。悬浮按钮和抽屉避开系统栏，消息渐变覆盖顶部。Chrome 和旧 APK 的偏移默认为零。

**软键盘**　1.6 的 LAYOUT_FULLSCREEN 使系统把内容避让交给应用，原先只处理顶部，键盘可能覆盖 WebView。1.7.1 起由外层 FrameLayout 一次处理系统下发的 WindowInsets。API 30 起使用 setDecorFitsSystemWindows(false)，取系统栏、屏幕开孔和输入法的联合边距。旧版保留 adjustResize，读取分发到内容区的剩余边距。左右和底部由容器避让，顶部留给网页渐变。消费处理过的边距，避免子视图再次扣减。

**应用内更新**　1.8 起 WebView 使用 AppVersion/版本号 和 AppUpdate/1。设置打开后发送 check-update。原生只从本机固定 /Codex.apk 读取至私有缓存，限制 16 MiB，禁用代理和重定向。用 PackageManager 验证包名、当前签名和版本代码，只有更高版本可选。每次发布须递增 versionCode。用户点击 /update-app 时由原生拦截，要求本机顶层页面、直接手势且无重定向。首次授权由系统处理。安装前复验，交给 PackageInstaller 会话与非导出接收器处理确认。网页无权指定 APK 地址或安装参数。

### 构建与签名

打包公开分发的 APK 和配套源码请按[发布说明](RELEASE.md)在隔离目录构建。下面的命令用于更新本机安装包。

**安卓构建**　原生入口是包 local.termux.codexdesk 的 Main Activity。最低 API 26，目标 API 33。WebView 的 CodexDesk/1 标识决定配对入口。准备 Android SDK 33 的 android.jar、aapt、JDK、d8、zip、zipalign、apksigner 和 Node。签名前执行 zipalign 4，签名后用 zipalign -c 4 复验；仅验签不能发现未对齐的 resources.arsc。发布更新前检查版本号和原签名文件。

```sh
cd "$HOME/chrome-chat/android"
mkdir -p classes ../install
sh build.sh
apksigner verify --verbose ../install/Codex.apk
```

脚本会重写下载目录内的 APK。缺少 signing.p12 时脚本会生成新签名，该签名不能覆盖已安装的旧签名应用。正式更新应先找回原密钥及对应密码文件。网页修改无需执行构建。

## 常见故障

| 现象 | 优先检查 |
| --- | --- |
| 浏览器拒绝连接 | 用首页 GET 命令验证 8787，查看 .runlog、socket.log、.bootlog。HEAD 不是当前健康检查方法 |
| 页面可开但 403 | 使用 127.0.0.1 而非其他主机名。执行 open.sh 恢复 Chrome 授权，再给 APK 生成新码 |
| 侧栏显示离线 | 运行 check-shared.cjs，核对目标会话是否被独立终端占用。共享服务用 daemon.sh 探测 |
| 新代码没有生效 | 确认改的是 mobile.html 或运行进程加载的模块。检查启动目录，按代码层次刷新或重启 |
| 升级 Codex 后读取失败 | 对照 codex.cjs 的数据库文件名、字段与 schema/。用 `codex app-server generate-ts --help` 检查当前生成选项，在临时目录生成后比较。不要手动改写用户数据库 |
