#!/usr/bin/env bash

set -euo pipefail

verify_digest() {
  local ref="$1:$RELEASE_SHA"
  local expected="$2"
  local actual
  # プラットフォーム別の値ではなく、公開時の最上位の digest を比較する。
  actual=$(docker buildx imagetools inspect "$ref" --format '{{json .Manifest}}' | jq -er '.digest')
  if [[ "$actual" != "$expected" ]]; then
    echo "::error::Digest mismatch for $ref (expected $expected, got $actual)"
    exit 1
  fi
  echo "Verified $ref"
}

verify_digest "$IMAGE" "$APP_DIGEST"
verify_digest "$IMAGE-migrate" "$MIGRATE_DIGEST"
