#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

for script in \
  "$DEPLOY_DIR/release.sh" \
  "$DEPLOY_DIR/update-env.sh" \
  "$DEPLOY_DIR/release-env-policy.sh" \
  "$DEPLOY_DIR/supabase-push.sh" \
  "$DEPLOY_DIR/supabase-selfhost/database-migrate.sh"
do
  bash -n "$script"
done

python3 -c "import ast, sys; ast.parse(open(sys.argv[1]).read())" \
  "$DEPLOY_DIR/list_worktrees.py"

if grep -R -n --exclude-dir=tests --include='*.sh' --include='*.bat' \
    -- '--linked' "$DEPLOY_DIR"; then
  printf '%s\n' 'FAIL: executable deployment path still contains --linked' >&2
  exit 1
fi

grep -Fq 'supabase db push --db-url "$TARGET_DATABASE_URL"' \
  "$DEPLOY_DIR/supabase-push.sh"
bash "$SCRIPT_DIR/release-env-policy.test.sh"
bash "$SCRIPT_DIR/supabase-push.test.sh"
python3 "$SCRIPT_DIR/list-worktrees.test.py"
python3 "$SCRIPT_DIR/update-env.test.py"
python3 "$SCRIPT_DIR/release-flow.test.py"

printf '%s\n' 'PASS: deploy script test suite'
