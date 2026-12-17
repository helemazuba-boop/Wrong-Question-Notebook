#!/usr/bin/env bash
set -Eeuo pipefail
for arg do
  case "$arg" in --release*|--built-from*|--*-image*) echo 'Use release.sh to deploy images.' >&2; exit 2;; esac
done
exec python3 "$(dirname "${BASH_SOURCE[0]}")/env_update.py" "$@"
