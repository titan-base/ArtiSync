#!/usr/bin/env bash

# CT103 の定期バックアップと同じ保存先・世代管理を使う。
set -euo pipefail

script_dir=$(dirname -- "${BASH_SOURCE[0]}")
source "$script_dir/compose.sh"
cd /opt/artisync
use_compose current.env

backup_dir=/var/backups/artisync/postgres
marker=$(mktemp)
trap 'rm -f -- "$marker"' EXIT

service=artisync-db-backup.service
systemctl start "$service"
result=$(systemctl show --value -p Result "$service")
status=$(systemctl show --value -p ExecMainStatus "$service")
if [[ "$result" != success || "$status" != 0 ]]; then
  echo "Database backup failed: Result=$result ExecMainStatus=$status" >&2
  exit 1
fi

# 定期実行と重なった場合も、対象を一意に特定できるときだけ進む。
dump=$(find "$backup_dir" -maxdepth 1 -type f -newer "$marker" -size +0c -print)
if [[ -z "$dump" || "$dump" == *$'\n'* ]]; then
  echo "Expected exactly one new nonempty PostgreSQL backup" >&2
  exit 1
fi

"${compose[@]}" exec -T db pg_restore --file=/dev/null < "$dump"
stat -c 'Verified database backup: %n (%s bytes)' "$dump"
sha256sum -- "$dump"
