#!/bin/bash
# Install only the signed local build. Client registration stays in the desktop UI.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
root="${RECORDLY_OUTPUT:-$HOME/Library/Caches/RecordlyDesktop/local-build}"
build="$root/mac-arm64/Recordly.app"
app="/Applications/Recordly.app"
launcher="$HOME/.local/bin/recordly"
skill="$HOME/.agents/skills/recordly"
requirement='identifier "local.recordly.desktop"'
codesign --verify --strict --deep -R="$requirement" "$build"
if [[ -e "$app" ]]; then
  designated=$(codesign -d -r- "$app" 2>&1 | sed -n 's/^designated => //p')
  [[ "$designated" == "$requirement"* ]]
  next=$(codesign -d -r- "$build" 2>&1 | sed -n 's/^designated => //p')
  if [[ "$designated" != "$next" ]]; then
    echo "本机签名要求发生变化，已保留当前安装及其授权。请使用原签名身份重新构建。" >&2
    exit 1
  fi
  codesign --verify --strict -R="$designated" "$build"
  # The native recorder and MCP window helper can also be the requesting process.
  native="Contents/Resources/app.asar.unpacked/electron/native/bin/darwin-arm64"
  for file in "$native/recordly-screencapturekit-helper" "$native/recordly-native-cursor-monitor" \
              "Contents/Resources/recordly-mcp/window-capture"; do
    if [[ -f "$app/$file" ]]; then
      prior=$(codesign -d -r- "$app/$file" 2>&1 | sed -n 's/^designated => //p')
      candidate=$(codesign -d -r- "$build/$file" 2>&1 | sed -n 's/^designated => //p')
      if [[ -z "$prior" || "$prior" != "$candidate" ]]; then
        echo "录制助手签名身份改变，已保留当前安装及授权。" >&2
        exit 1
      fi
      codesign --verify --strict -R="$prior" "$build/$file"
    fi
  done
fi
if pgrep -x 'Recordly' >/dev/null; then
  echo "请先保存工程并退出正在运行的 Recordly。" >&2
  exit 1
fi
if [[ -L "$launcher" || -L "$skill" || -L "$skill/SKILL.md" ]]; then
  echo "安装位置为符号链接，请先核实位置。" >&2
  exit 1
fi
if [[ -e "$launcher" ]] && ! grep -qF '/Applications/Recordly.app/Contents' "$launcher"; then
  echo "已有其他同名命令，保留原命令。" >&2
  exit 1
fi
backup="${RECORDLY_BACKUP_ROOT:-$HOME/Library/Application Support/RecordlyDesktopBuild/backups}"
mkdir -p "$backup" "$HOME/.local/bin" "$skill"
stage=$(mktemp -d "$backup/recordly-private-install.XXXXXXXX")
ditto "$build" "$stage/new.app"
codesign --verify --deep --strict "$stage/new.app"
before=$(node scripts/upgrade-authorization.mjs snapshot)
[[ ${#before} == 64 ]]
if [[ -f "$skill/SKILL.md" ]]; then cp -p "$skill/SKILL.md" "$stage/old-skill.md"; fi
if [[ -f "$launcher" ]]; then cp -p "$launcher" "$stage/old-launcher"; fi
rollback_install() {
  # Never restore an old profile. A concurrent revocation must stay effective.
  if [[ -e "$app" ]]; then mv "$app" "$stage/failed.bundle"; fi
  if [[ -d "$stage/previous.bundle" ]]; then mv "$stage/previous.bundle" "$app"; fi
  if [[ -f "$stage/old-launcher" ]]; then cp -p "$stage/old-launcher" "$launcher"
  elif cmp -s scripts/recordly "$launcher"; then rm -f "$launcher"; fi
  if [[ -f "$stage/old-skill.md" ]]; then cp -p "$stage/old-skill.md" "$skill/SKILL.md"
  elif cmp -s skills/recordly/SKILL.md "$skill/SKILL.md"; then rm -f "$skill/SKILL.md"; fi
  echo "安装未完成，已回退程序，未改写用户授权。" >&2
}
if [[ -e "$app" ]]; then mv "$app" "$stage/previous.bundle"; fi
trap rollback_install EXIT
mv "$stage/new.app" "$app"
install -m 755 scripts/recordly "$launcher"
install -m 600 skills/recordly/SKILL.md "$skill/SKILL.md"
codesign --verify --deep --strict "$app"
"$launcher" --version
printf '%s' "$before" | node scripts/upgrade-authorization.mjs verify "$launcher"
trap - EXIT
echo "安装完成，升级备份保存在 $stage"
echo "已保留原有客户端授权。新增客户端可在「设置 → Agent 接入」中管理。"
