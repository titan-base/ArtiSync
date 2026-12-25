#!/usr/bin/env bash

# deploy.sh がロックを保持したまま呼び出す。
start_app() {
  local ref=$1 expected_id=$2
  local local_id app_id
  check_images "$ref" "$migrate_image" || return 1
  local_id=$(docker image inspect --format '{{.Id}}' "$ref") || return 1
  if [[ "$local_id" != "$expected_id" ]]; then
    echo "Application image ID changed" >&2
    return 1
  fi
  "${compose[@]}" up --no-deps --no-build --pull never --wait --wait-timeout 180 app || return 1
  check_container app "$ref" "$expected_id" 'running healthy' || return 1
  check_document_schema || return 1
  app_id=$(container_id app) || return 1

  # ホストのポート割り当てに依存せず、更新したコンテナ内で応答内容を検証する。
  docker exec "$app_id" node --input-type=module -e '
    const response = await fetch("http://127.0.0.1:3000/api/health", {
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    if (response.status !== 200 || (await response.json()).status !== "ok") {
      throw new Error("Application health check failed");
    }
  '
}

check_release() {
  check_images "$1" "$migrate_image" || return 1
  check_container app "$1" "$2" 'running healthy' || return 1
  check_container migrate "$migrate_image" "$migrate_image_id" 'exited 0'
}

record_current() (
  local temp
  temp=$(mktemp .current.env.XXXXXXXX) || return 1
  trap 'rm -f -- "$temp"' EXIT
  write_images "$temp" "$1" "$migrate_image" || return 1
  use_compose "$temp"
  check_release "$1" "$2" || return 1
  mv -fT -- "$temp" current.env || return 1
  use_compose current.env
  check_release "$1" "$2"
)

check_rollback_app() {
  local saved_id local_id
  saved_id=$(< "$release_dir/previous-app.id")
  local_id=$(docker image inspect --format '{{.Id}}' "$previous_app")
  if [[ "$saved_id" != "$previous_app_id" || "$local_id" != "$saved_id" ]]; then
    echo "Previous application image has changed" >&2
    exit 1
  fi
  check_container app "$previous_app" "$saved_id" 'running healthy'
}

update_app() {
  check_images "$app_image" "$migrate_image"
  check_container migrate "$migrate_image" "$migrate_image_id" 'exited 0'
  if [[ "$forward_only" == false ]]; then
    check_rollback_app
  fi

  if start_app "$app_image" "$app_image_id"; then
    if ! record_current "$app_image" "$app_image_id"; then
      echo "Could not verify current.env. Check running images before retrying." >&2
      exit 1
    fi
    if [[ "$forward_only" == true ]]; then
      rm -- "$migration_marker"
    fi
    echo "Application healthy for $RELEASE_SHA"
    return 0
  fi

  if [[ "$forward_only" == true ]]; then
    echo "Application update failed after 0006_workspaces. Deploy a corrected release. Legacy rollback disabled." >&2
    exit 2
  fi

  # DB の変更は維持し、旧 app と適用済み migrate を組み合わせる。
  echo "Application update failed. Restoring $previous_app" >&2
  local rollback_env="$release_dir/rollback.env"
  write_images "$rollback_env" "$previous_app" "$migrate_image" || exit 2
  use_compose "$rollback_env"
  if ! start_app "$previous_app" "$previous_app_id"; then
    echo "Application rollback failed. Manual recovery required." >&2
    exit 2
  fi
  if ! record_current "$previous_app" "$previous_app_id"; then
    echo "Rollback could not be recorded. Check current.env before retrying." >&2
    exit 2
  fi
  echo "Previous application restored. Deployment failed." >&2
  exit 1
}
