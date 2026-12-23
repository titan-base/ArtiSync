#!/usr/bin/env bash

# CT103 の定期バックアップと同じ保存先・世代管理を使う。
set -euo pipefail

cd /opt/artisync
compose=(
  docker compose
  --env-file .env
  -f source/compose.prod.yaml
  -f compose.override.yaml
)
backup_dir=/var/backups/artisync/postgres
marker=$(mktemp)
trap 'rm -f -- "$marker"' EXIT

systemctl start artisync-db-backup.service

# サービスが起動済みで何も作成されなかった場合に、過去のダンプを使わない。
files=$(find "$backup_dir" -maxdepth 1 -type f -newer "$marker" -size +0c -print)
while IFS= read -r file; do
  [[ -n "$file" ]] || continue

  # DB には接続せず、ダンプ全体を SQL に展開できるか確認する。
  if "${compose[@]}" exec -T db pg_restore --file=/dev/null < "$file"; then
    echo "Verified database backup: $file"
    exit 0
  fi
done <<< "$files"

echo "No new readable PostgreSQL backup found in $backup_dir" >&2
exit 1
