#!/bin/sh
# Package a reviewed local commit. No tag creation, network access or publication.
set -eu
umask 077
cd "$(dirname "$0")/.."
root=$(pwd -P)
test -z "$(git status --porcelain)" || { echo '请先检查并提交工作区改动' >&2; exit 1; }
rev=$(git rev-parse --verify HEAD)
version=$(node -p 'require("fs").readFileSync("android/AndroidManifest.xml","utf8").match(/android:versionName="(\d+\.\d+\.\d+)"/)[1]')
name="Phone-agent-v$version"
out="$root/install/$name"
test ! -e "$out" || { echo '目标发布目录已存在，保留原文件' >&2; exit 1; }
for file in android.jar signing.p12 .pass; do
  test -s "android/$file" || { echo '请按开发指南准备 SDK 和本地签名材料' >&2; exit 1; }
done
mkdir -p install
tmp=$(mktemp -d "$root/install/.release.XXXXXXXX")
trap 'find "$tmp" -depth -delete' EXIT
mkdir "$tmp/dist"
git archive --format=zip --prefix=chrome-chat/ -o "$tmp/dist/$name-source.zip" "$rev"
cd "$tmp"
unzip -q "dist/$name-source.zip"
test -f chrome-chat/LICENSE
test -f chrome-chat/docs/demo/index.html
# Reject unexpected hidden paths, local assets, symlinks and binary formats.
node <<'JS'
const fs=require('node:fs')
for(const p of fs.readdirSync('chrome-chat',{recursive:true})){
 const st=fs.lstatSync('chrome-chat/'+p)
 if(st.isSymbolicLink()||/(^|\/)(node_modules|install|sessions|history|transcripts|chat-files|attachments|storage|schema)(\/|$)/.test(p))throw Error('发布包包含本地路径')
 if(st.isDirectory())continue
 if(/^(\.gitignore|\.github\/workflows\/ci\.yml|LICENSE|(?:preview\/)?package(?:-lock)?\.json|(?:icon192|icon512|mask512|android\/res\/drawable-nodpi\/icon)\.png)$/.test(p))continue
 if(/^(README\.en\.md|docs\/screenshots\/(sidebar|codex|claude|antigravity)\.png)$/.test(p))continue
 if(!/^[\w/-]+\.(?:sh|js|cjs|css|html|md|c|py|xml|java|webmanifest|svg)$/.test(p))throw Error('请复核发布包中的非源码文件')
}
JS
cd chrome-chat/android
mkdir classes ../install
for file in android.jar signing.p12 .pass; do ln -s "$root/android/$file" "$file"; done
sh build.sh
apk="$tmp/dist/$name.apk"
cp ../install/Codex.apk "$apk"
apksigner verify "$apk"
zipalign -c 4 "$apk"
unzip -p "$apk" classes.dex > "$tmp/packed.dex"
cmp classes.dex "$tmp/packed.dex"
if test -f "$root/install/Codex.apk"; then
  fingerprint() { apksigner verify --print-certs "$1" | sed -n '/certificate SHA-256 digest:/p'; }
  previous=$(fingerprint "$root/install/Codex.apk")
  test -n "$previous" && test "$previous" = "$(fingerprint "$apk")" || { echo '签名与本机安装包不匹配' >&2; exit 1; }
fi
cd "$tmp/dist"
printf '%s\n' "$rev" > COMMIT
sha256sum "$name.apk" "$name-source.zip" COMMIT > SHA256SUMS
sha256sum -c SHA256SUMS
mv -T "$tmp/dist" "$out"
echo "$out"
