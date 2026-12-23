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

"${compose[@]}" up --no-deps --no-build --pull never --wait --wait-timeout 180 app
app_id=$(container_id app)
running_image=$(docker container inspect --format '{{.Config.Image}}' "$app_id")
if [[ "$running_image" != "$app_image" ]]; then
  echo "Unexpected running application image" >&2
  exit 1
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
echo "Application healthy for $RELEASE_SHA"
