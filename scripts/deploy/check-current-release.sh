#!/usr/bin/env bash

set -euo pipefail

main_sha=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq '.object.sha')
if [[ ! "$main_sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "::error::Invalid SHA returned for main"
  exit 1
fi

if [[ "$RELEASE_SHA" == "$main_sha" ]]; then
  echo "is_current=true" >> "$GITHUB_OUTPUT"
else
  echo "::notice::Skipping release $RELEASE_SHA because main is now at $main_sha"
  echo "is_current=false" >> "$GITHUB_OUTPUT"
  if [[ ${GITHUB_EVENT_NAME:-} == workflow_dispatch ]]; then
    echo "::error::Requested release is no longer the latest main commit" >&2
    exit 1
  fi
fi
