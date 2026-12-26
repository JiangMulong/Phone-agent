# 消息分支

[使用说明](../../README.md#从一条消息创建分支) · [开发指南](../DEVELOPMENT.md) · [测试规范](../CONTRIBUTING.md) · [生效与重载](../DEVELOPMENT.md#生效与重载)

创建分支只复制选中位置之前及该位置的上下文。创建和首次发送是两个独立操作，核对目标引擎后才发送历史。

## 截点与快照

分支使用独立的 `op=branch`，走已有各引擎请求封装。来源由 `source.provider/id/index` 定位，索引包含工具行。网页和桥接共用 `branch-snapshot.js`，服务端重新读取源对话、校验项目与截点前快照，排除工具、进度、后续内容和队列。旧后端不认识分支时应提示更新，不回退到空白新建。

## 附件与原生分叉

`branches.cjs` 只接收结构化文字和附件哈希引用，按源会话权限逐个读取并校验内容，临时目录在请求结束时清理。Claude Code 和 Antigravity 用已有私有附件存储。Codex 的手机快照及附件在 `~/.local/share/phone-agent/branches`，删除分支时一并清理，不写入官方历史库。原生分支仍要保存手机快照，子线程本地历史表只有新增消息。仅符合权限、项目、已完成整轮、无内联附件等条件时使用 `thread/fork` 的 `lastTurnId`，只绑定截点前的文件引用。RPC 结果不明时不再次创建。

## 首次发送与兼容边界

通用分支用目标引擎的新建权限。首次提交时 Codex 用 `additionalContext.previous_chat` 与既有 ChatGPT 文件上传，Claude Code 和 Antigravity 复用 `previousChat`、图片与 ACP 接口。未发送的历史媒体不计入自动续聊阈值。Claude 的会话状态按对话隔离，现有投影没有可靠的原始消息 UUID。Antigravity 的交互命令与当前非交互适配不同，不能用当前会话末尾替代用户选择的消息位置。

附件读取与自动续聊共用的约束见[历史附件和自动续聊](media.md)。

## 专项回归

以下命令从项目根目录运行。

运行 `node test-branches.cjs`、`node test-engine-branch.cjs`、`node test-codex-branch.cjs` 和 `node test-native-branch.cjs`。前两项使用合成历史及模拟引擎，后两项使用独立 HOME 的 Codex app-server 与本机模拟模型。检查九种来源与目标组合、消息截止、原生权限、附件独立回看、首轮失败和重试。

真机用自建测试记录分别验证复制旁分支、纯附件分支、取消携带历史附件、模型切换和刷新后分支记录。核对右上角菜单不误操作切换前的会话。
