#!/usr/bin/env bash

set -euo pipefail

script_dir=$(dirname -- "${BASH_SOURCE[0]}")
source "$script_dir/target-compose.sh"

# 稼働中の DB を使い、migrate の終了状態を次回の事前チェック用に残す。
"${compose[@]}" up -d --no-deps --no-build --pull never --force-recreate migrate
id=$(container_id migrate)

# docker wait はコンテナの終了コードを標準出力に返す。
result=$(docker wait "$id")
if [[ "$result" != 0 ]]; then
  echo "Database migration failed (exit $result)" >&2
  exit 1
fi
echo "Database migration completed for $RELEASE_SHA"
