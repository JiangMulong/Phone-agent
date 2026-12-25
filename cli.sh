set -eu
dir="$HOME/chrome-chat"
sh "$dir/start.sh"
exec codex resume --remote "unix://$dir/mobile.sock" "${1:-$(cat "$dir/current")}"
