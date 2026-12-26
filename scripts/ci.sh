#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

for file in *.cjs *.js preview/*.cjs preview/viewer.js docs/demo/*.cjs; do
  node --check "$file"
done
for file in *.sh scripts/*.sh android/build.sh; do
  sh -n "$file"
done
node <<'JS'
const fs = require('node:fs')
const html = fs.readFileSync('mobile.html', 'utf8')
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
if (!scripts.length) throw Error('没有找到页面脚本')
for (const [, source] of scripts) new Function(source)
JSON.parse(fs.readFileSync('manifest.webmanifest', 'utf8'))
console.log('页面脚本与清单语法通过')
JS

# 仅运行明确列出的模拟测试。部分其他测试会操作真实服务和会话。
work=$(mktemp -d)
trap 'find "$work" -depth -delete' EXIT
export HOME="$work" TMPDIR="$work"
sh test-setup.sh
for file in test-engine-router.cjs test-prompts.cjs test-connection-status.cjs \
  test-render.cjs test-adaptive-poll.cjs test-attachments-ui.cjs \
  preview/test-directory-identity.cjs; do
  echo "运行 $file"
  node "$file"
done
node docs/demo/build.cjs --check
