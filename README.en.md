# Phone-agent for Android

[简体中文](README.md) · [License](LICENSE) · [Release guide (Chinese)](docs/RELEASE.md)

Run Codex, Claude Code and Antigravity in Termux. Follow tool activity, queue a message, review project files or branch a conversation from your phone. The browser and the optional Android app share a local service.

<p align="center">
  <img width="24%" alt="Project sidebar" src="docs/screenshots/sidebar.png">
  <img width="24%" alt="Codex task progress" src="docs/screenshots/codex.png">
  <img width="24%" alt="Claude Code queue" src="docs/screenshots/claude.png">
  <img width="24%" alt="Antigravity branch" src="docs/screenshots/antigravity.png">
</p>

Open `docs/demo/index.html` in a browser after extracting the source archive. The screenshots show this offline demo with fictional conversations. The interface is in Chinese.

## Quick start

1. Install [Termux](https://github.com/termux/termux-app#installation) on Android. The development device uses ARM64. In Termux, run the following commands.

   ```sh
   pkg update
   pkg install git nodejs npm codex curl util-linux coreutils termux-tools
   codex
   ```

2. Sign in, complete one conversation to initialize the Codex databases, then exit to the shell. Startup requires Codex even if you plan to use another engine. Set up other CLIs separately.
3. Extract the release source archive and put the included `chrome-chat` directory in your Termux home. Alternatively, copy the HTTPS clone URL from GitHub and run `git clone <URL> "$HOME/chrome-chat"` with your URL in place of `<URL>`.
4. Start the service and authorize the browser.

   ```sh
   cd "$HOME/chrome-chat" && sh setup.sh && sh open.sh
   ```

Keep the authorization link private. Use `sh ~/chrome-chat/open.sh` to reopen the app. To check the environment without installing dependencies, run `sh ~/chrome-chat/setup.sh --check`.

## Optional Android app

Install the APK from the same release. In the authorized browser, open **设置 → 安装与配对 → 生成配对码** and enter the eight-digit code in the app. The code expires in five minutes. The APK still needs the Termux service.

Model providers receive requests through their respective clients. Check project permissions and attachments before sending. Some Android filesystems block hard links, which can prevent copying or moving project files. Keep the originals until you verify the destination.

## Contributing

Install development dependencies with `npm ci --include=dev --ignore-scripts` and `npm ci --prefix preview --ignore-scripts` in a fresh checkout. Run `sh scripts/ci.sh` with Node.js 26. Use fictional data in tests and screenshots. See the [contribution guide](docs/CONTRIBUTING.md) for device tests.

Project code is licensed under [GPL-3.0-only](LICENSE). Third-party engines, dependencies and models have their own terms.
