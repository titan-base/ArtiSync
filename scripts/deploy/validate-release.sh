#!/usr/bin/env bash

# コマンドの失敗・未定義変数の参照・パイプ内の失敗を検出する。
set -euo pipefail

# sha256: に続く64桁の小文字16進数のみ許可する。
if [[ ! "${APP_DIGEST:-}" =~ ^sha256:[0-9a-f]{64}$ ]]; then
  echo "::error::Invalid application image digest"
  exit 1
fi

if [[ ! "${MIGRATE_DIGEST:-}" =~ ^sha256:[0-9a-f]{64}$ ]]; then
  echo "::error::Invalid migration image digest"
  exit 1
fi

# Gitの完全なコミットSHA（40桁の小文字16進数）のみ許可する。
if [[ ! "${RELEASE_SHA:-}" =~ ^[0-9a-f]{40}$ ]]; then
  echo "::error::Invalid release SHA"
  exit 1
fi

echo "Release information validated successfully."
