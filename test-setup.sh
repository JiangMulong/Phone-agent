#!/data/data/com.termux/files/usr/bin/sh
set -eu
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export HOME="$work" PATH="$work/bin:$PATH"
mkdir -p "$HOME/chrome-chat/preview" "$HOME/.codex" "$HOME/bin"
cp setup.sh "$HOME/chrome-chat/"
cd "$HOME/chrome-chat"
for tool in node curl flock setsid nohup termux-open-url codex; do
  printf '#!%s\nexit 0\n' "$(command -v sh)" > "$HOME/bin/$tool"
done
printf '#!%s\n' "$(command -v sh)" > "$HOME/bin/npm"
cat >> "$HOME/bin/npm" <<'MOCK'
case "$1" in
  ci) test ! -e node_modules && mkdir node_modules && echo ci >> "$HOME/calls" ;;
  ls) test -d node_modules ;;
  *) exit 1 ;;
esac
MOCK
chmod +x "$HOME"/bin/*
if sh setup.sh 2>/dev/null; then exit 1; fi
touch "$HOME/.codex/state_5.sqlite" "$HOME/.codex/thread_history_1.sqlite"
if sh setup.sh --check 2>/dev/null; then exit 1; fi
test ! -e current && test ! -e "$HOME/calls" || exit 1
sh setup.sh
test -f current
echo sample > current
sh setup.sh
sh setup.sh --check
test "$(cat current)" = sample
test "$(wc -l < "$HOME/calls")" -eq 2
echo 'setup OK'
