#!/usr/bin/env bash

set -euo pipefail

# CT103 でも両方の digest とリリース SHA を取得開始前に検証する。
script_dir=$(dirname -- "${BASH_SOURCE[0]}")
bash "$script_dir/validate-release.sh"

pull_and_verify() {
  local service=$1 ref=$2
  local error reason refs
  # Docker の診断には認証情報が含まれ得るため、固定の理由だけを出力する。
  if ! error=$(docker --config /etc/artisync/docker image pull "$ref" 2>&1 >/dev/null); then
    case "$error" in
      *unauthorized*|*denied*|*"401 Unauthorized"*|*"403 Forbidden"*) reason="GHCR authentication or permission denied" ;;
      *"manifest unknown"*|*"manifest not found"*) reason="image manifest not found" ;;
      *timeout*|*"no such host"*) reason="registry connection failed" ;;
      *) reason="Docker image pull failed" ;;
    esac
    echo "$service: $reason" >&2
    exit 1
  fi

  # 同じイメージに複数の参照がある場合も、リポジトリ名を含む行全体で比較する。
  if ! refs=$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$ref" 2>/dev/null); then
    echo "$service: could not inspect local image" >&2
    exit 1
  fi
  if ! grep -Fxq -- "$ref" <<< "$refs"; then
    echo "$service: expected reference missing from RepoDigests" >&2
    exit 1
  fi
}

# 取得先を固定し、Actions で照合した digest のイメージを取得する。
image=ghcr.io/titan-base/artisync
pull_and_verify app "$image@$APP_DIGEST"
pull_and_verify migrate "$image-migrate@$MIGRATE_DIGEST"

echo "Pulled and verified both images for release $RELEASE_SHA"
