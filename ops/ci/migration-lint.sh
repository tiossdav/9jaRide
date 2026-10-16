#!/usr/bin/env bash
# Rollback-safety lint for migrations. A migration that REMOVES or REWRITES something the previous release still uses breaks an
# application rollback. New or changed files under backend/db/migrations/ may not contain such statements unless the file says,
# in a comment, that it is a deliberate "contract" step:   -- contract: approved <reason>
# Usage: migration-lint.sh <base-ref>     (default origin/main)
set -euo pipefail
BASE="${1:-origin/main}"
bad=0
files=$(git diff --name-only --diff-filter=AM "$BASE"...HEAD -- 'backend/db/migrations/*.sql' || true)
[ -n "$files" ] || { echo "no migration changes"; exit 0; }
for f in $files; do
  grep -qiE '^\s*--\s*contract:\s*approved' "$f" && { echo "ok (contract step): $f"; continue; }
  # strip comments, then look for statements the previous release cannot survive
  hits=$(sed -E 's/--.*$//' "$f" | tr '\n' ' ' | grep -oiE \
    "drop[[:space:]]+(table|column|index|constraint|function|trigger)[^;]*|alter[[:space:]]+table[^;]*(rename|drop[[:space:]]+column|alter[[:space:]]+column[^;]*(type|set[[:space:]]+not[[:space:]]+null))[^;]*|truncate[^;]*|delete[[:space:]]+from[[:space:]]+[a-z_]+[[:space:]]*;" || true)
  if [ -n "$hits" ]; then
    echo "::error file=$f::destructive or breaking statement without '-- contract: approved <reason>':"; echo "$hits" | sed 's/^/    /'; bad=1
  else echo "ok: $f"; fi
done
exit $bad
