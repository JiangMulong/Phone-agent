set -eu
cd "$HOME/chrome-chat"
umask 077
exec 9>.daemon-lock
flock -x 9
online() {
 node -e 'require("./shared.cjs")("thread/loaded/list").then(()=>process.exit(0),()=>process.exit(1))'
}
if online; then exit 0; fi
(cd "$HOME"; exec nohup setsid codex app-server --listen "unix://$HOME/chrome-chat/mobile.sock") >socket.log 2>&1 </dev/null 9>&- &
pid=$!
for i in $(seq 1 50); do
 sleep .2
 online && exit 0
 kill -0 "$pid" 2>/dev/null || break
done
cat socket.log >&2
exit 1
