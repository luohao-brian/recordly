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
if [[ -f "$skill/SKILL.md" ]]; then cp "$skill/SKILL.md" "$stage/old-skill.md"; fi
if [[ -f "$launcher" ]]; then cp "$launcher" "$stage/old-launcher"; fi
if [[ -e "$app" ]]; then mv "$app" "$stage/previous.bundle"; fi
if ! mv "$stage/new.app" "$app"; then
  if [[ -d "$stage/previous.bundle" ]]; then mv "$stage/previous.bundle" "$app"; fi
  exit 1
fi
install -m 755 scripts/recordly "$launcher"
install -m 600 skills/recordly/SKILL.md "$skill/SKILL.md"
codesign --verify --deep --strict "$app"
"$launcher" --version
echo "安装完成，升级备份保存在 $stage"
echo "请在「设置 → Agent 接入」管理各客户端的授权。"
