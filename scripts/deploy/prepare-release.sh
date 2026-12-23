#!/usr/bin/env bash

set -euo pipefail

script_dir=$(dirname -- "${BASH_SOURCE[0]}")
bash "$script_dir/validate-release.sh" >&2

cd /opt/artisync
umask 077
unset APP_IMAGE MIGRATE_IMAGE
compose=(docker compose --env-file .env -f source/compose.prod.yaml -f compose.override.yaml)

current_image() {
  local service="$1"
  local id ref running_id local_id
  id=$("${compose[@]}" ps --all --quiet "$service")
  if [[ -z "$id" || "$id" == *$'\n'* ]]; then
    echo "Expected exactly one container for $service" >&2
    exit 1
  fi

  # 初回のローカルタグも扱い、タグが別のイメージに付け替わっていたら停止する。
  ref=$(docker container inspect --format '{{.Config.Image}}' "$id")
  running_id=$(docker container inspect --format '{{.Image}}' "$id")
  if [[ ! "$ref" =~ ^[a-zA-Z0-9][a-zA-Z0-9._:/@-]*$ ]]; then
    echo "Invalid image reference for $service" >&2
    exit 1
  fi
  local_id=$(docker image inspect --format '{{.Id}}' "$ref")
  if [[ -z "$running_id" || "$local_id" != "$running_id" ]]; then
    echo "Image reference no longer matches the $service container" >&2
    exit 1
  fi
  echo "$ref"
}

previous_app=$(current_image app)
previous_migrate=$(current_image migrate)
image=ghcr.io/titan-base/artisync
target_app="$image@$APP_DIGEST"
target_migrate="$image-migrate@$MIGRATE_DIGEST"
docker image inspect "$target_app" "$target_migrate" > /dev/null

# 再試行時にも前回の切り戻し情報を残す。標準出力は後続処理に渡すパスだけにする。
mkdir -p releases
release_dir=$(mktemp -d "$PWD/releases/$RELEASE_SHA.XXXXXXXX")
printf 'APP_IMAGE=%s\nMIGRATE_IMAGE=%s\n' "$previous_app" "$previous_migrate" > "$release_dir/previous.env"
printf 'APP_IMAGE=%s\nMIGRATE_IMAGE=%s\n' "$target_app" "$target_migrate" > "$release_dir/target.env"
echo "$release_dir"
