#!/usr/bin/env bash

set -euo pipefail

script_dir=$(dirname -- "${BASH_SOURCE[0]}")
bash "$script_dir/validate-release.sh"

cd /opt/artisync
release_dir=${1:?Pass the directory returned by prepare-release.sh}
if [[ ! "$release_dir" =~ ^/opt/artisync/releases/([0-9a-f]{40})\.[a-zA-Z0-9]{8}$ || "${BASH_REMATCH[1]}" != "$RELEASE_SHA" ]]; then
  echo "Invalid directory for this release" >&2
  exit 1
fi

unset APP_IMAGE MIGRATE_IMAGE
compose=(
  docker compose
  --env-file .env
  --env-file "$release_dir/target.env"
  -f source/compose.prod.yaml
  -f compose.override.yaml
)

# override 適用後の実際のイメージを、DB の変更前に照合する。
image=$("${compose[@]}" config --format json migrate |
  python3 -c 'import json, sys; print(json.load(sys.stdin)["services"]["migrate"]["image"])')
if [[ "$image" != "ghcr.io/titan-base/artisync-migrate@$MIGRATE_DIGEST" ]]; then
  echo "Unexpected migration image" >&2
  exit 1
fi

# 稼働中の DB を使い、migrate の終了状態を次回の事前チェック用に残す。
"${compose[@]}" up -d --no-deps --no-build --pull never --force-recreate migrate
id=$("${compose[@]}" ps --all --quiet migrate)
if [[ -z "$id" || "$id" == *$'\n'* ]]; then
  echo "Expected exactly one migration container" >&2
  exit 1
fi

# docker wait はコンテナの終了コードを標準出力に返す。
result=$(docker wait "$id")
if [[ "$result" != 0 ]]; then
  echo "Database migration failed (exit $result)" >&2
  exit 1
fi
echo "Database migration completed for $RELEASE_SHA"
