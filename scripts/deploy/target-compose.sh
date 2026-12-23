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

# DB の変更前とアプリ更新前に、override 適用後の両イメージを照合する。
app_image="ghcr.io/titan-base/artisync@$APP_DIGEST"
migrate_image="ghcr.io/titan-base/artisync-migrate@$MIGRATE_DIGEST"
"${compose[@]}" config --format json | python3 -c '
import json
import sys

services = json.load(sys.stdin)["services"]
for service, expected in (("app", sys.argv[1]), ("migrate", sys.argv[2])):
    if services[service]["image"] != expected:
        sys.exit(f"Unexpected image for {service}")
' "$app_image" "$migrate_image"

container_id() {
  local service="$1"
  local id
  id=$("${compose[@]}" ps --all --quiet "$service")
  if [[ -z "$id" || "$id" == *$'\n'* ]]; then
    echo "Expected exactly one container for $service" >&2
    exit 1
  fi
  echo "$id"
}
