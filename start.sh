cd "$HOME/chrome-chat" || exit 1
sh ./daemon.sh || exit 1
umask 077
ready() {
  [ -s .url ] && curl --noproxy '*' -fs --max-time 1 -o /dev/null http://127.0.0.1:8787/
}
if ! ready; then
  nohup setsid node bridge.cjs >.runlog 2>&1 </dev/null &
  pid=$!
  for i in $(seq 1 40); do
    sleep 0.1
    ready && break
    kill -0 "$pid" 2>/dev/null || break
  done
  ready || exit 1
fi
if [ ! -e .paired ] && [ "${1-}" != --background ]; then
  termux-open-url "$(cat .url)" || echo '请运行 sh ~/chrome-chat/open.sh 授权浏览器'
fi
