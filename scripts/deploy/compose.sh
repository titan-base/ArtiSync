#!/usr/bin/env bash

# /opt/artisync で呼び出し、シェルの値による上書きを防ぐ。
use_compose() {
  unset APP_IMAGE MIGRATE_IMAGE
  compose=(
    docker compose
    --env-file .env
    --env-file "$1"
    -f source/compose.prod.yaml
    -f compose.override.yaml
  )
}

check_images() {
  # 展開した設定には秘密情報が含まれるため、照合結果だけを返す。
  "${compose[@]}" config --format json | python3 -c '
import json
import sys

services = json.load(sys.stdin)["services"]
for service, expected in (("app", sys.argv[1]), ("migrate", sys.argv[2])):
    if services[service]["image"] != expected:
        sys.exit(f"Unexpected image for {service}")
' "$1" "$2"
}

container_id() {
  local service="$1"
  local id
  id=$("${compose[@]}" ps --all --quiet "$service") || return 1
  if [[ -z "$id" || "$id" == *$'\n'* ]]; then
    echo "Expected exactly one container for $service" >&2
    return 1
  fi
  echo "$id"
}

check_container() {
  local service=$1 ref=$2 image_id=$3 state=$4
  local id actual format
  id=$(container_id "$service") || return 1
  format='{{.Config.Image}} {{.Image}} {{.State.Status}}'
  if [[ "$service" == app ]]; then
    format+=' {{.State.Health.Status}}'
  else
    format+=' {{.State.ExitCode}}'
  fi
  actual=$(docker container inspect --format "$format" "$id") || return 1
  if [[ "$actual" != "$ref $image_id $state" ]]; then
    echo "Unexpected image or state for $service" >&2
    return 1
  fi
}

query_database() {
  "${compose[@]}" exec -T db sh -c '
    exec psql -X -v ON_ERROR_STOP=1 -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"
  ' sh "$1"
}

# app 更新時と切り戻し時に、文書機能が必要とする列を読み出せるか確認する。
check_document_schema() {
  query_database '
    SELECT workspace_id, project_id FROM public.documents LIMIT 0;
    SELECT workspace_id, project_id FROM public.document_folders LIMIT 0;
    SELECT user_id FROM public.document_save_requests LIMIT 0;'
}

write_images() {
  printf 'APP_IMAGE=%s\nMIGRATE_IMAGE=%s\n' "$2" "$3" > "$1"
}
