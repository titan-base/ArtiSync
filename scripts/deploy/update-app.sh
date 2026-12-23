#!/usr/bin/env bash

set -euo pipefail

script_dir=$(dirname -- "${BASH_SOURCE[0]}")
source "$script_dir/target-compose.sh"

# --no-deps で依存サービスを起動しないため、対象の migrate の成功を先に確認する。
migrate_id=$(container_id migrate)
migration=$(docker container inspect --format '{{.Config.Image}} {{.State.Status}} {{.State.ExitCode}}' "$migrate_id")
if [[ "$migration" != "$migrate_image exited 0" ]]; then
  echo "Expected a successful migration for this release" >&2
  exit 1
fi

# 退避後に別のリリースに切り替わった場合や、ローカルタグが変わった場合は更新しない。
previous_image=$(sed -n 's/^APP_IMAGE=//p' "$release_dir/previous.env")
current_id=$(container_id app)
current_image=$(docker container inspect --format '{{.Config.Image}}' "$current_id")
if [[ -z "$previous_image" || "$previous_image" != "$current_image" ]]; then
  echo "Saved application image does not match the current container" >&2
  exit 1
fi
previous_id=$(docker image inspect --format '{{.Id}}' "$previous_image")
current_image_id=$(docker container inspect --format '{{.Image}}' "$current_id")
if [[ "$previous_id" != "$current_image_id" ]]; then
  echo "Previous application image has changed" >&2
  exit 1
fi

start_app() {
  local expected_image="$1"
  local app_id running_image
  "${compose[@]}" up --no-deps --no-build --pull never --wait --wait-timeout 180 app || return 1
  app_id=$(container_id app) || return 1
  running_image=$(docker container inspect --format '{{.Config.Image}}' "$app_id") || return 1
  if [[ "$running_image" != "$expected_image" ]]; then
    echo "Unexpected running application image" >&2
    return 1
  fi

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

rollback_app() {
  trap - EXIT
  echo "Application update failed. Restoring $previous_image" >&2
  # app のみ上書きし、適用済みのマイグレーションは維持する。
  export APP_IMAGE="$previous_image"
  if ! start_app "$previous_image"; then
    echo "Application rollback failed. Manual recovery required." >&2
    exit 2
  fi
  echo "Previous application restored. Deployment failed." >&2
  exit 1
}

# 更新開始後の失敗だけを切り戻しの対象にする。
trap rollback_app EXIT
start_app "$app_image"
trap - EXIT
echo "Application healthy for $RELEASE_SHA"
