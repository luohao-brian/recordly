#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$PWD/node_modules/.bin:$PATH"
export RECORDLY_LOCAL_BUILD=1
export RECORDLY_OUTPUT="${RECORDLY_OUTPUT:-$HOME/Library/Caches/RecordlyDesktop/local-build}"
test "$(uname -sm)" = "Darwin arm64"
if [[ ! -x node_modules/.bin/vite ]]; then npm ci --ignore-scripts --no-audit --no-fund; fi
if [[ ! -f node_modules/electron/path.txt ]]; then node node_modules/electron/install.js; fi
if [[ ! -d services/recordly-mcp/node_modules ]]; then npm ci --prefix services/recordly-mcp --ignore-scripts --no-audit --no-fund; fi
npm run install:ffmpeg
for tool in node_modules/ffmpeg-static/ffmpeg{,.ffprobe}; do
  "$tool" -hide_banner -protocols > /dev/null
  if "$tool" -hide_banner -protocols | grep -Eq '^[[:space:]]+(http|https|tcp|udp|tls|srt|rtmp|ftp)$'; then
    echo "本机版要求禁用网络协议，请重新构建 FFmpeg。" >&2
    exit 1
  fi
done
node scripts/build-native-helpers.mjs --local
node services/recordly-mcp/build.mjs .tmp/recordly-mcp
npm run typecheck
vite build
npm run normalize:electron-main-cjs
npm run smoke:electron-main-cjs
electron-builder --mac --arm64 --dir --config electron-builder.local.cjs --publish never
/usr/bin/python3 scripts/sign-local-macos.py --init "$RECORDLY_OUTPUT/mac-arm64/Recordly.app"
