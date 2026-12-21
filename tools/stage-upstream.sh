#!/usr/bin/env bash
# A disposable Actions checkout only. Preserve the existing CLI's three-way merge.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "$1" =~ ^[0-9a-f]{40}$ ]]
python3 -B tools/sync.py sync --main-only --main "$1" --write
git add -A
git diff --cached --exit-code -- .github tools scripts/publication_guard.py
git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit -q -m "Sync Recordly community main $1"
echo "tree=$(git rev-parse HEAD^{tree})" >> "$GITHUB_OUTPUT"
