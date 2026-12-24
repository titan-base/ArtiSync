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

source "$script_dir/compose.sh"
use_compose "$release_dir/target.env"
app_image="ghcr.io/titan-base/artisync@$APP_DIGEST"
migrate_image="ghcr.io/titan-base/artisync-migrate@$MIGRATE_DIGEST"
check_images "$app_image" "$migrate_image"
