#!/usr/bin/env bash

# CT103 のデプロイ入口。RELEASE_SHA、APP_DIGEST、MIGRATE_DIGEST を環境変数で受け取る。
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
bash "$script_dir/validate-release.sh"

cd /opt/artisync
unset APP_IMAGE MIGRATE_IMAGE

# 切り戻しが終わるまで同じロックを保持し、競合した実行は待機させない。
exec 9>>.deploy.lock
if ! flock -n 9; then
  echo "Could not acquire the production deployment lock" >&2
  exit 1
fi

bash "$script_dir/preflight.sh"
bash "$script_dir/pull-images.sh"
release_dir=$(bash "$script_dir/prepare-release.sh")
echo "Prepared release: $release_dir"

# イメージ取得後、DB を変更する直前にバックアップを取る。
bash "$script_dir/backup-db.sh"
bash "$script_dir/migrate.sh" "$release_dir"
bash "$script_dir/update-app.sh" "$release_dir"
