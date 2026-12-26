#!/data/data/com.termux/files/usr/bin/sh
set -eu
umask 077
fail() { echo "$*" >&2; exit 1; }
case "${1-}" in
  ''|--check) ;;
  *) fail '用法：sh setup.sh [--check]' ;;
esac
cd "$(dirname "$0")"
[ "$(pwd -P)" = "$HOME/chrome-chat" ] || fail '请将源码放在 Termux 的 $HOME/chrome-chat 目录。'
for tool in node npm curl flock setsid nohup termux-open-url codex; do
  command -v "$tool" >/dev/null || fail "缺少 $tool，请先按 README 安装 Termux 软件包。"
done
node -e 'require("node:sqlite")' || fail '请使用支持 node:sqlite 的 Node.js。'
for db in state_5 thread_history_1; do
  [ -r "$HOME/.codex/$db.sqlite" ] || fail '请先在 Termux 运行 codex，登录并完成一次对话。若已完成，请核对开发指南中的版本和数据库结构。'
done
for dir in . preview; do
  (
    cd "$dir"
    if [ "${1-}" != --check ] && [ ! -e node_modules ]; then
      npm ci --omit=dev --ignore-scripts --no-audit --no-fund
    fi
    npm ls --omit=dev --depth=0 || fail "请检查 $dir 的依赖。已有 node_modules 时请按开发指南手动更新。"
    node -e 'for (const dep of Object.keys(require("./package.json").dependencies)) require(dep)'
  )
done
if [ ! -e current ]; then
  [ "${1-}" != --check ] || fail '缺少 current，请运行 sh setup.sh。'
  (set -C; : > current)
fi
[ -f current ] && [ -r current ] || fail 'current 应为可读文件。'
echo '环境检查通过。运行 sh open.sh 启动服务并打开浏览器。'
