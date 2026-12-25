set -eu
cd "$HOME/chrome-chat"
if [ -e .paired ]; then
 sh ./start.sh
 termux-open-url "$(cat .url)"
else
 sh ./start.sh
fi
