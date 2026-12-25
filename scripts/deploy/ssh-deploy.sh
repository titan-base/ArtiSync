#!/bin/bash -p
set -u
export LC_ALL=C

# SSH から受信したリリース情報を検証する。
receive_release() {
  local pattern
  pattern='^deploy ([0-9a-f]{40}) (sha256:[0-9a-f]{64}) (sha256:[0-9a-f]{64})$'

  if [[ ! ${SSH_ORIGINAL_COMMAND-} =~ $pattern ]]; then
    echo "Invalid deployment request" >&2
    exit 64
  fi

  # 検証済みの3値を引数にして自身を root で再実行する。
  exec /usr/bin/sudo -n -- /usr/local/bin/artisync-ssh-deploy \
    "${BASH_REMATCH[1]}" \
    "${BASH_REMATCH[2]}" \
    "${BASH_REMATCH[3]}" </dev/null
}

# root 権限で引数を再検証し、デプロイを実行する。
run_deployment() {
  local sha_pattern='^[0-9a-f]{40}$'
  local digest_pattern='^sha256:[0-9a-f]{64}$'
  local status unit

  if [[ $# -ne 3 ]] ||
     [[ ! $1 =~ $sha_pattern ]] ||
     [[ ! $2 =~ $digest_pattern ]] ||
     [[ ! $3 =~ $digest_pattern ]]; then
    echo "Invalid deployment request" >&2
    exit 64
  fi

  # SSH 切断後もサービスは journal に出力しながら処理を続ける。
  unit="artisync-deploy-$1-$(cat /proc/sys/kernel/random/uuid).service"
  echo "Deployment unit: $unit"
  # oneshot は更新中の SIGTERM を正常終了として扱わない。
  /usr/bin/systemd-run --unit="$unit" --wait --collect --service-type=oneshot \
    --property=StandardOutput=journal --property=StandardError=journal \
    /usr/bin/env -i \
    HOME=/root \
    PATH=/usr/sbin:/usr/bin:/sbin:/bin \
    LC_ALL=C \
    RELEASE_SHA="$1" \
    APP_DIGEST="$2" \
    MIGRATE_DIGEST="$3" \
    /usr/local/lib/artisync/deploy.sh </dev/null

  status=$?
  /usr/bin/journalctl --unit="$unit" --no-pager --output=cat >&2

  case "$status" in
    0|1|2)
      exit "$status"
      ;;
    *)
      /usr/bin/logger -t artisync-deploy -- \
        "Unexpected deploy.sh exit status: $status"
      echo "Unexpected deployment failure. Check CT103 logs." >&2
      exit 70
      ;;
  esac
}

# 実行権限に応じて処理を分ける。
if [[ $EUID -eq 0 ]]; then
  run_deployment "$@"
else
  receive_release
fi
