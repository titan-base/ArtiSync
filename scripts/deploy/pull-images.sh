#!/usr/bin/env bash

set -euo pipefail

# CT103 でも両方の digest とリリース SHA を取得開始前に検証する。
script_dir=$(dirname -- "${BASH_SOURCE[0]}")
bash "$script_dir/validate-release.sh"

# 取得先を固定し、Actions で照合した digest のイメージを取得する。
image=ghcr.io/titan-base/artisync
docker image pull "$image@$APP_DIGEST"
docker image pull "$image-migrate@$MIGRATE_DIGEST"

echo "Pulled both images for release $RELEASE_SHA"
