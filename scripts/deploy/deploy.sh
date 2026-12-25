#!/usr/bin/env bash

# CT103 のデプロイ入口。RELEASE_SHA、APP_DIGEST、MIGRATE_DIGEST を環境変数で受け取る。
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
source "$script_dir/compose.sh"
source "$script_dir/update-app.sh"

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
  local id actual ref image_id state
  check_images "$previous_app" "$previous_migrate"
  if [[ "$forward_only" == false ]]; then
    check_container app "$previous_app" "$previous_app_id" 'running healthy'
  fi
  id=$(container_id migrate)
  # 中断後は終了済みの migrate だけが current.env より先に進んでいることがある。
  actual=$(docker container inspect --format '{{.Config.Image}} {{.Image}} {{.State.Status}} {{.State.ExitCode}}' "$id")
  read -r ref image_id state <<< "$actual"
  previous_migrate_id=''
  if [[ "$state" == 'exited 0' ]]; then
    if [[ "$ref" == "$previous_migrate" ]]; then
      previous_migrate_id=$(docker image inspect --format '{{.Id}}' "$previous_migrate")
    fi
    if [[ "$ref" != "$previous_migrate" || "$image_id" != "$previous_migrate_id" ]]; then
      previous_migrate_id=''
      echo "Warning: completed migrate differs from current.env. Keeping the last recorded reference." >&2
    fi
  elif [[ "$state" =~ ^exited\ [1-9][0-9]*$ ]]; then
    echo "Warning: previous migration failed ($state). Using current.env for the last recorded release." >&2
  else
    echo "Migration is still active or its state is unknown" >&2
    exit 1
  fi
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

  # 初回移行の中断後は app が停止中、または起動に失敗した新版の場合がある。
  if [[ "$forward_only" == true ]]; then
    previous_app=$(sed -n 's/^APP_IMAGE=//p' current.env)
    [[ "$previous_app" =~ ^[a-zA-Z0-9][a-zA-Z0-9._:/@-]*$ ]] || exit 1
    echo "Resuming 0006_workspaces without application rollback" >&2
  else
    previous_app=$(current_image app)
    previous_app_id=$(docker image inspect --format '{{.Id}}' "$previous_app")
  fi
  # 失敗・中断で残ったコンテナとは別に、最後に記録した参照を退避する。
  previous_migrate=$(sed -n 's/^MIGRATE_IMAGE=//p' current.env)
  if [[ ! "$previous_migrate" =~ ^[a-zA-Z0-9][a-zA-Z0-9._:/@-]*$ ]]; then
    echo "Invalid MIGRATE_IMAGE in current.env" >&2
    exit 1
  fi
  check_previous
}

prepare_release() {
  # pull 中に稼働版が変わっていないことを再確認する。
  check_previous
  app_image="ghcr.io/titan-base/artisync@$APP_DIGEST"
  migrate_image="ghcr.io/titan-base/artisync-migrate@$MIGRATE_DIGEST"
  app_image_id=$(docker image inspect --format '{{.Id}}' "$app_image")
  migrate_image_id=$(docker image inspect --format '{{.Id}}' "$migrate_image")

  # digest 照合済みのリリースに含めた Compose 定義と実機のファイルを比較する。
  if ! docker run --rm --network none --pull never --entrypoint cat "$migrate_image" /app/compose.prod.yaml |
    cmp -s - source/compose.prod.yaml; then
    echo "Could not verify source/compose.prod.yaml against the release" >&2
    exit 1
  fi

  mkdir -p releases
  release_dir=$(mktemp -d "$PWD/releases/$RELEASE_SHA.XXXXXXXX")
  write_images "$release_dir/previous.env" "$previous_app" "$previous_migrate"
  write_images "$release_dir/target.env" "$app_image" "$migrate_image"
  if [[ "$forward_only" == false ]]; then
    printf '%s\n' "$previous_app_id" > "$release_dir/previous-app.id"
  fi
  if [[ -n "$previous_migrate_id" ]]; then
    printf '%s\n' "$previous_migrate_id" > "$release_dir/previous-migrate.id"
  fi
  use_compose "$release_dir/target.env"
  check_images "$app_image" "$migrate_image"
  echo "Prepared release: $release_dir"
}

check_empty_documents() {
  local counts
  counts=$(query_database 'SELECT (SELECT count(*) FROM public.documents),
    (SELECT count(*) FROM public.document_folders),
    (SELECT count(*) FROM public.document_save_requests)') || return 1
  echo "Legacy rows (documents|document_folders|document_save_requests): $counts" >&2
  if [[ "$counts" != '0|0|0' ]]; then
    echo "Existing rows require a data migration before 0006_workspaces" >&2
    return 1
  fi
}

check_migration_compatibility() {
  legacy=$(query_database "SELECT EXISTS (
    SELECT FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'documents' AND column_name = 'owner_id'
  )")
  if [[ "$legacy" == t ]]; then
    check_empty_documents
    return 0
  fi
  [[ "$legacy" == f ]] || exit 1
  check_document_schema
}

begin_workspace_migration() {
  # 再起動をまたいでも、稼働版の記録・照合が完了するまで旧版への切り戻しを禁止する。
  touch "$migration_marker"
  forward_only=true
  echo "Starting 0006_workspaces. Automatic rollback to the legacy app is disabled." >&2
  "${compose[@]}" stop app
  # 最初の確認からバックアップ完了までに文書が作成された場合は移行前に中止する。
  if ! check_empty_documents; then
    use_compose current.env
    "${compose[@]}" start app
    rm -- "$migration_marker"
    exit 1
  fi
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

migration_marker=.0006-workspaces-pending
forward_only=false
if [[ -f "$migration_marker" ]]; then
  forward_only=true
fi
preflight
bash "$script_dir/pull-images.sh"
prepare_release
check_migration_compatibility
bash "$script_dir/backup-db.sh"
if [[ "$legacy" == t ]]; then
  begin_workspace_migration
fi
run_migration
update_app
