#!/usr/bin/env bash

# CT103 の更新前に、現在の本番構成とコンテナの状態を確認する。
set -euo pipefail

cd /opt/artisync
compose=(
  docker compose
  --env-file .env
  -f source/compose.prod.yaml
  -f compose.override.yaml
)

# 展開後の設定には認証情報が含まれるため、検証結果だけを使う。
"${compose[@]}" config --quiet

check_service() {
  local service="$1"
  local format="$2"
  local expected="$3"
  local id actual

  # 停止済みの migrate も対象にし、コンテナの欠落や重複を検出する。
  id=$("${compose[@]}" ps --all --quiet "$service")
  if [[ -z "$id" || "$id" == *$'\n'* ]]; then
    echo "Expected exactly one container for $service" >&2
    exit 1
  fi

  actual=$(docker container inspect --format "$format" "$id")
  if [[ "$actual" != "$expected" ]]; then
    echo "$service: expected $expected, got $actual" >&2
    exit 1
  fi
  echo "$service: $actual"
}

check_service db '{{.State.Status}} {{.State.Health.Status}}' 'running healthy'
check_service migrate '{{.State.Status}} {{.State.ExitCode}}' 'exited 0'
check_service app '{{.State.Status}} {{.State.Health.Status}}' 'running healthy'
