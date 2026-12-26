# Phone-agent for Android

[简体中文](README.md) · [Quick start](#quick-start) · [Downloads](https://github.com/JiangMulong/Phone-agent/releases/latest) · [Controls](#using-the-chinese-interface) · [Troubleshooting](#troubleshooting) · [License](LICENSE)

Run Codex, Claude Code and Antigravity in Termux. Follow tool activity, queue a message, review project files or branch a conversation from your phone. The browser and the optional Android app share a local service.

<p align="center">
  <img width="24%" alt="Project sidebar" src="docs/screenshots/sidebar.png">
  <img width="24%" alt="Codex task progress" src="docs/screenshots/codex.png">
  <img width="24%" alt="Claude Code queue" src="docs/screenshots/claude.png">
  <img width="24%" alt="Antigravity branch" src="docs/screenshots/antigravity.png">
</p>

**Try the interface offline.** Download and extract the [v1.10.2 source package](https://github.com/JiangMulong/Phone-agent/releases/download/v1.10.2/Phone-agent-v1.10.2-source.zip), then open `docs/demo/index.html` in a browser. Switch engines at the bottom, open the sidebar with ☰ and tap a tool step to expand it. The demo uses fictional conversations and never contacts a model. The screenshots above show the Chinese interface.

## Quick start

**Start with Termux and a browser.** The optional APK opens the same local service in a separate window. It cannot run the engines on its own. You need a working Codex CLI and an account to start the service, even if you plan to use another engine later.

### 1. Prepare your phone

Install [Termux](https://github.com/termux/termux-app#installation) on Android. Development and testing use ARM64. Package availability may vary on other architectures. Run these commands in Termux.

```sh
pkg update
pkg install git nodejs npm codex curl util-linux coreutils termux-tools
codex
```

Sign in, send a simple message and wait for a reply. Exit Codex to return to the Termux prompt. This first conversation initializes the databases that Phone-agent reads.

### 2. Get the code

For a fresh installation of **v1.10.2**, run the following command. The scripts expect the directory name `chrome-chat`.

```sh
git clone --branch v1.10.2 --depth 1 https://github.com/JiangMulong/Phone-agent.git "$HOME/chrome-chat"
```

If you already downloaded the release ZIP, skip the clone. Extract it and use the Android system file manager to copy the included `chrome-chat` folder into the Termux home directory. Check that `$HOME/chrome-chat/start.sh` exists. Keep any existing installation separate.

### 3. Open your first conversation

```sh
cd "$HOME/chrome-chat" && sh setup.sh && sh open.sh
```

Setup checks your tools and databases and installs the runtime dependencies for the app and file viewer. The browser opens a private authorization link. Keep it on your device.

Tap **☰ → ＋ 新建** (New chat), check the project and permissions, then select **Codex**. Try asking “What files are in this project? Please do not change anything.” A reply confirms that the browser, local service and engine can communicate.

To return later, run `sh ~/chrome-chat/open.sh` in Termux.

## Using the Chinese interface

| On screen | What it does |
| --- | --- |
| ☰ → 搜索对话 | Search conversations across projects and engines. |
| ＋ 新建 | Start a conversation. The engine stays fixed for that conversation. |
| 文件 | Browse project files. Long-press a file for more actions. |
| 设置 | Open settings, including appearance, engine configuration and pairing. |
| 排队 | Send a follow-up after the current task finishes. |
| 撤回 | Remove a pending message from the queue. |
| 插入 | Send a queued message to an active shared Codex or Claude Code task when available. |
| 移到队首 | Make a queued Antigravity message the next one to run. |
| 继续队列 | Resume a paused queue after reviewing pending messages. |

**Try another engine on the same problem.** Tap the branch icon beside the copy button under a message, then choose an engine. The branch inherits the conversation through that message. Both conversations share the same project files, so edits made in one affect the other. A conversation branch does not create a Git branch.

### Optional engines

- **Claude Code** requires a working local Claude Code installation. Choose Claude Code in a new chat and follow the provider setup prompts. Switching providers can send prior conversation context, images and tool results to the newly selected service.
- **Antigravity** requires the [Antigravity CLI](https://antigravity.google/docs/cli). Make sure `agy` is available on your PATH or in `~/.local/bin`. Restart the bridge when idle after installing it. Some approvals are unavailable in noninteractive mode. Review permissions before enabling YOLO, which skips tool approvals.

## Optional Android app

1. Download the APK matching your source version from [GitHub Releases](https://github.com/JiangMulong/Phone-agent/releases). For v1.10.2, choose `Phone-agent-v1.10.2.apk`. Android will display the app name **Codex**.
2. Install and open the app on the same phone. Keep the Termux service running.
3. In the authorized Chrome tab, tap **☰ → 设置** (Settings) **→ 安装与配对** (Install and pair) **→ 生成配对码** (Generate pairing code).
4. Enter the eight digits in the app. The code works once and expires after five minutes.

To verify a release, download the versioned source ZIP, APK, `COMMIT` and `SHA256SUMS` to one directory. Run `sha256sum -c SHA256SUMS` there and check that all three entries report OK. Use the project’s versioned ZIP for this check. GitHub’s automatically generated archives have different filenames and checksums.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Setup reports a missing database | Finish one Codex conversation in Termux. If the error persists, compare your version with the development baseline below. |
| The browser cannot connect or asks for authorization | Run `sh ~/chrome-chat/open.sh` again. Android may have stopped the local service. |
| No pairing button appears | Open the authorized Chrome tab on the same phone. The APK accepts codes and Chrome generates them. |
| A file copy or move fails | Some Android filesystems restrict hard links. Keep the original until you verify the destination. |

Run these checks after installation. The development baseline is Node.js 26.15.1 and Codex CLI 0.180.0. Other versions may use different SQLite schemas or experimental APIs.

```sh
node --version
codex --version
sh ~/chrome-chat/setup.sh --check
curl --noproxy '*' -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8787/
```

A status of `200` means the local page is reachable. Send a message to check model access separately.

## Privacy and support

The browser connects to a local service on your phone. Model requests still go to the configured providers. Review permissions, attachments and project rules before sending. Never share authorization links, pairing codes, private keys or unedited conversation logs.

For [bug reports](https://github.com/JiangMulong/Phone-agent/issues), include your Android, Node.js and CLI versions, the steps to reproduce with fictional data, and the expected and actual behavior.

## Contributing

Install development dependencies with `npm ci --include=dev --ignore-scripts` and `npm ci --prefix preview --ignore-scripts` in a fresh checkout. Run `sh scripts/ci.sh` with Node.js 26. Use fictional data in tests and screenshots. See the [contribution guide](docs/CONTRIBUTING.md) for device tests.

Project code is licensed under [GPL-3.0-only](LICENSE). Third-party engines, dependencies and models have their own terms.
