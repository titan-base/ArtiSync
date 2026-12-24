#!/usr/bin/env bash

# CT103 のデプロイ入口。RELEASE_SHA、APP_DIGEST、MIGRATE_DIGEST を環境変数で受け取る。
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
source "$script_dir/compose.sh"

current_image() {
  local id ref
  id=$(container_id "$1") || return 1
  ref=$(docker container inspect --format '{{.Config.Image}}' "$id") || return 1
  if [[ ! "$ref" =~ ^[a-zA-Z0-9][a-zA-Z0-9._:/@-]*$ ]]; then
    echo "Invalid image reference for $1" >&2
    return 1
  fi
  echo "$ref"
}

check_previous() {
  check_images "$previous_app" "$previous_migrate"
  check_container app "$previous_app" "$previous_app_id" 'running healthy'
  check_container migrate "$previous_migrate" "$previous_migrate_id" 'exited 0'
}

preflight() {
  local db_id state
  use_compose current.env
  db_id=$(container_id db)
  state=$(docker container inspect --format '{{.State.Status}} {{.State.Health.Status}}' "$db_id")
  if [[ "$state" != 'running healthy' ]]; then
    echo "Database is not healthy" >&2
    exit 1
  fi

  previous_app=$(current_image app)
  previous_migrate=$(current_image migrate)
  previous_app_id=$(docker image inspect --format '{{.Id}}' "$previous_app")
  previous_migrate_id=$(docker image inspect --format '{{.Id}}' "$previous_migrate")
  check_previous
}

prepare_release() {
  # pull 中に稼働版が変わっていないことを再確認する。
  check_previous
  app_image="ghcr.io/titan-base/artisync@$APP_DIGEST"
  migrate_image="ghcr.io/titan-base/artisync-migrate@$MIGRATE_DIGEST"
  app_image_id=$(docker image inspect --format '{{.Id}}' "$app_image")
  migrate_image_id=$(docker image inspect --format '{{.Id}}' "$migrate_image")

  mkdir -p releases
  release_dir=$(mktemp -d "$PWD/releases/$RELEASE_SHA.XXXXXXXX")
  write_images "$release_dir/previous.env" "$previous_app" "$previous_migrate"
  write_images "$release_dir/target.env" "$app_image" "$migrate_image"
  printf '%s\n' "$previous_app_id" > "$release_dir/previous-app.id"
  printf '%s\n' "$previous_migrate_id" > "$release_dir/previous-migrate.id"
  use_compose "$release_dir/target.env"
  check_images "$app_image" "$migrate_image"
  echo "Prepared release: $release_dir"
}

run_migration() {
  local id result
  check_images "$app_image" "$migrate_image"
  "${compose[@]}" up -d --no-deps --no-build --pull never --force-recreate migrate
  id=$(container_id migrate)
  result=$(docker wait "$id")
  if [[ "$result" != 0 ]]; then
    echo "Database migration failed (exit $result)" >&2
    exit 1
  fi
  check_container migrate "$migrate_image" "$migrate_image_id" 'exited 0'
  echo "Database migration completed for $RELEASE_SHA"
}

bash "$script_dir/validate-release.sh"
cd /opt/artisync
umask 077

# 切り戻しが終わるまで同じロックを保持し、競合した実行は待機させない。
exec 9>>.deploy.lock
if ! flock -n 9; then
  echo "Could not acquire the production deployment lock" >&2
  exit 1
fi

preflight
bash "$script_dir/pull-images.sh"
prepare_release
bash "$script_dir/backup-db.sh"
run_migration
bash "$script_dir/update-app.sh" "$release_dir"
