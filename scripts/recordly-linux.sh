#!/bin/sh
set -eu
umask 077
app="$HOME/.local/opt/recordly"
profile="${XDG_CONFIG_HOME:-$HOME/.config}/RecordlyDesktop/mcp"
exec /usr/bin/env -i HOME="$HOME" USER="$(id -un)" PATH=/usr/bin:/bin LANG=C.UTF-8 \
  ELECTRON_RUN_AS_NODE=1 "$app/recordly" "$app/resources/recordly-mcp/cli.mjs" "$profile" "$@"
