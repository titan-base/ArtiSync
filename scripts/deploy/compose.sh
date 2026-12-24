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

write_images() {
  printf 'APP_IMAGE=%s\nMIGRATE_IMAGE=%s\n' "$2" "$3" > "$1"
}
