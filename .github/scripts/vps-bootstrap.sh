#!/usr/bin/env bash
# One-shot, idempotent server bootstrap for the GitHub -> VPS update path.
#
#   MODE=status   read-only: what the server thinks is deployed, timer state
#   MODE=source   write /opt/aop/shared/deploy-source.env (repo + branch) and
#                 verify that the server can reach the new repository
#   MODE=deploy   run pull-latest.sh --force (backup -> migrate -> restart ->
#                 health -> rollback) and report the deployed commit
#
# Everything runs as root over SSH; no secret is printed.
set -uo pipefail
set +x
# Remote diagnostics can contain environment values or request URLs.  Keep all
# captures private; only the explicit scalar filter below is printed.
umask 077

say()  { printf ':: %s\n' "$*"; }
note() { printf '   %s\n' "$*"; }
warn() { printf '!! %s\n' "$*"; }
die()  { printf '!! ERROR: %s\n' "$*" >&2; exit 1; }
summary() {
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ] && [ -w "${GITHUB_STEP_SUMMARY}" ]; then
    printf -- '- %s\n' "$*" >> "$GITHUB_STEP_SUMMARY"
  fi
}
first_env() {
  local name
  for name in "$@"; do
    if [ -n "${!name:-}" ]; then printf '%s' "${!name}"; return 0; fi
  done
  return 1
}

MODE="${MODE:-status}"
REPO_SLUG="${REPO_SLUG:-lLeMatl/LaLaMoz}"
BRANCH_NAME="${BRANCH_NAME:-main}"

HOST="$(first_env VPS_HOST VPS_HOSTNAME VPS_IP SSH_HOST || true)"
PORT="$(first_env VPS_SSH_PORT VPS_PORT SSH_PORT || true)"; PORT="${PORT:-22}"
USER_NAME="$(first_env VPS_SSH_USER VPS_USER VPS_USERNAME SSH_USER || true)"; USER_NAME="${USER_NAME:-root}"
PRIVATE_KEY="$(first_env VPS_SSH_PRIVATE VPS_SSH_PRIVATE_KEY VPS_SSH_KEY VPS_KEY SSH_PRIVATE_KEY || true)"
APP_DIR="$(first_env VPS_APP_DIR || true)"; APP_DIR="${APP_DIR:-/opt/aop}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

[ -n "$HOST" ] || die "no VPS host secret"
[ -n "$PRIVATE_KEY" ] || die "no ssh private key secret"
[[ "$APP_DIR" =~ ^/[A-Za-z0-9_./-]+$ && "$APP_DIR" != *..* ]] || die "invalid VPS app path"
[[ "$REPO_SLUG" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ && "$REPO_SLUG" != *..* ]] || die "invalid repository slug"
[[ "$BRANCH_NAME" =~ ^[A-Za-z0-9._/-]+$ && "$BRANCH_NAME" != *..* && "$BRANCH_NAME" != /* && "$BRANCH_NAME" != *- ]] \
  || die "invalid branch name"

RAW_DIR=$(mktemp -d)
trap 'rm -rf "$RAW_DIR"' EXIT
print_scalars() {
  # Validate each field's shape, not just its name.  A compromised remote must
  # not be able to turn an arbitrary string into an allowed-looking status line.
  awk -F= '
    function emit(key, value) { print key "=" value }
    {
      key=$1; value=substr($0, index($0, "=") + 1)
      if (key == "deployed_sha" && ((length(value) >= 7 && length(value) <= 40 && value ~ /^[0-9a-f]+$/) || value == "unknown" || value == "missing")) emit(key, value)
      else if (key == "source_env" && value ~ /^(present|missing|written)$/) emit(key, value)
      else if (key == "source_repo" && value ~ /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/) emit(key, value)
      else if (key == "source_branch" && value ~ /^[A-Za-z0-9._\/-]+$/) emit(key, value)
      else if (key == "timer_enabled" && value ~ /^(enabled|disabled|static|indirect|generated|transient|unknown)$/) emit(key, value)
      else if (key == "timer_active" && value ~ /^(active|inactive|failed|activating|deactivating|unknown)$/) emit(key, value)
      else if (key ~ /^(health_http|panel_api_http|codeload_http)$/ && length(value) == 3 && value ~ /^[0-9]+$/) emit(key, value)
      else if (key ~ /^(pull_status_rc|pull_check_rc|deploy_rc|last_run_lines)$/ && value ~ /^[0-9]+$/) emit(key, value)
      else if (key == "service" && value ~ /^(active|inactive|failed|unknown)$/) emit(key, value)
    }
  ' "$1" 2>/dev/null
}

mkdir -p ~/.ssh && chmod 700 ~/.ssh
SSH_HOST_KEY="$(first_env VPS_SSH_HOST_KEY VPS_HOST_KEY || true)"
SSH_HOST_FINGERPRINTS="$(printf '%s\n' "${VPS_HOST_FINGERPRINTS:-}" "${VPS_SSH_FINGERPRINT:-}" "${VPS_FINGERPRINT:-}" "${VPS_SSH_HOST_FINGERPRINT:-}")"
export SSH_HOST_KEY SSH_HOST_FINGERPRINTS
bash "$REPO_ROOT/deploy/ssh-host-key.sh" "$HOST" "$PORT" "$HOME/.ssh/known_hosts" \
  || die "SSH host pinning failed; configure VPS_SSH_HOST_KEY or VPS_HOST_FINGERPRINTS"
KEY_FILE="$RAW_DIR/login_key"; printf '%s\n' "$PRIVATE_KEY" > "$KEY_FILE"; chmod 600 "$KEY_FILE"

SSH_CMD=(ssh -p "$PORT" -o ConnectTimeout=20 -o UserKnownHostsFile="$HOME/.ssh/known_hosts"
         -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes -o LogLevel=ERROR -i "$KEY_FILE")
SSH_TARGET="$USER_NAME@$HOST"
remote() { "${SSH_CMD[@]}" "$SSH_TARGET" -- "$@"; }
remote_script() { printf '%s\n' "$2" | "${SSH_CMD[@]}" "$SSH_TARGET" -- bash -s -- "$1"; }

remote 'echo OK' >/dev/null 2>&1 || die "SSH to $SSH_TARGET failed"
say "connected as $USER_NAME@$HOST:$PORT"
say "mode: $MODE  repo: $REPO_SLUG  branch: $BRANCH_NAME  app: $APP_DIR"

case "$MODE" in
  status)
    # Do not cat environment files, journals, health JSON, or pull-latest output.
    S=$(cat <<REMOTE
set -u
if [ -r "$APP_DIR/shared/deployed-sha" ]; then
  SHA=\$(cat "$APP_DIR/shared/deployed-sha" 2>/dev/null)
  case "\$SHA" in
    ''|*[!0-9a-f]*) echo 'deployed_sha=unknown' ;;
    *) printf 'deployed_sha=%s\n' "\$SHA" ;;
  esac
else
  echo 'deployed_sha=missing'
fi
if [ -f "$APP_DIR/shared/deploy-source.env" ]; then echo 'source_env=present'; else echo 'source_env=missing'; fi
bash "$APP_DIR/current/deploy/pull-latest.sh" --status >/dev/null 2>&1
printf 'pull_status_rc=%s\n' "\$?"
bash "$APP_DIR/current/deploy/pull-latest.sh" --check >/dev/null 2>&1
printf 'pull_check_rc=%s\n' "\$?"
ENABLED=\$(systemctl is-enabled aop-pull-latest.timer 2>/dev/null || true)
case "\$ENABLED" in enabled|disabled|static|indirect|generated|transient) printf 'timer_enabled=%s\n' "\$ENABLED" ;; *) echo 'timer_enabled=unknown' ;; esac
ACTIVE=\$(systemctl is-active aop-pull-latest.timer 2>/dev/null || true)
case "\$ACTIVE" in active|inactive|failed|activating|deactivating) printf 'timer_active=%s\n' "\$ACTIVE" ;; *) echo 'timer_active=unknown' ;; esac
HEALTH_CODE=\$(curl -s -o /dev/null -w '%{http_code}' -m 5 -H 'X-Forwarded-Proto: https' http://127.0.0.1:8001/api/v1/health/ 2>/dev/null || true)
case "\$HEALTH_CODE" in [0-9][0-9][0-9]) printf 'health_http=%s\n' "\$HEALTH_CODE" ;; *) echo 'health_http=000' ;; esac
LAST_RUN_LINES=\$(journalctl -u aop-pull-latest.service -n 6 --no-pager 2>/dev/null | wc -l | tr -d ' ')
printf 'last_run_lines=%s\n' "\${LAST_RUN_LINES:-0}"
REMOTE
)
    if remote_script "$APP_DIR" "$S" >"$RAW_DIR/status.txt" 2>&1; then
      print_scalars "$RAW_DIR/status.txt"
    else
      warn "status probe failed; raw remote output suppressed"
      print_scalars "$RAW_DIR/status.txt" || true
    fi
    ;;

  source)
    note "writing $APP_DIR/shared/deploy-source.env"
    # REPO_SLUG and BRANCH_NAME were validated above; no remote input is evaluated.
    W=$(cat <<REMOTE
set -eu
F="$APP_DIR/shared/deploy-source.env"
T=\$(mktemp)
printf '# GitHub source for the server-side self-update (parsed as data, never sourced).\nREPO=%s\nBRANCH=%s\n' "$REPO_SLUG" "$BRANCH_NAME" > "\$T"
install -m 644 -o root -g root "\$T" "\$F"
rm -f "\$T"
echo 'source_env=written'
printf 'source_repo=%s\nsource_branch=%s\n' "$REPO_SLUG" "$BRANCH_NAME"
REMOTE
)
    if ! remote_script "$APP_DIR" "$W" >"$RAW_DIR/source-write.txt" 2>&1; then
      die "could not write deploy-source.env; raw output suppressed"
    fi
    print_scalars "$RAW_DIR/source-write.txt"

    say "verifying the server can reach $REPO_SLUG@$BRANCH_NAME"
    V=$(cat <<REMOTE
set -u
PANEL_CODE=\$(curl -s -o /dev/null -w '%{http_code}' -m 15 "https://api.github.com/repos/$REPO_SLUG/commits/$BRANCH_NAME" 2>/dev/null || true)
case "\$PANEL_CODE" in [0-9][0-9][0-9]) printf 'panel_api_http=%s\n' "\$PANEL_CODE" ;; *) echo 'panel_api_http=000' ;; esac
CODELOAD_CODE=\$(curl -s -o /dev/null -w '%{http_code}' --connect-timeout 10 --max-time 20 "https://codeload.github.com/$REPO_SLUG/tar.gz/refs/heads/$BRANCH_NAME" 2>/dev/null || true)
case "\$CODELOAD_CODE" in [0-9][0-9][0-9]) printf 'codeload_http=%s\n' "\$CODELOAD_CODE" ;; *) echo 'codeload_http=000' ;; esac
bash "$APP_DIR/current/deploy/pull-latest.sh" --check >/dev/null 2>&1
printf 'pull_check_rc=%s\n' "\$?"
REMOTE
)
    remote_script "$APP_DIR" "$V" >"$RAW_DIR/source-verify.txt" 2>&1 || true
    print_scalars "$RAW_DIR/source-verify.txt"
    summary "deploy-source.env set to $REPO_SLUG@$BRANCH_NAME"
    ;;

  deploy)
    say "running pull-latest.sh --force (backup, migrate, restart, health, rollback)"
    D=$(cat <<REMOTE
set -u
bash "$APP_DIR/current/deploy/pull-latest.sh" --force >/dev/null 2>&1
DEPLOY_RC=\$?
printf 'deploy_rc=%s\n' "\$DEPLOY_RC"
if [ -r "$APP_DIR/shared/deployed-sha" ]; then
  SHA=\$(cat "$APP_DIR/shared/deployed-sha" 2>/dev/null)
  case "\$SHA" in ''|*[!0-9a-f]*) echo 'deployed_sha=unknown' ;; *) printf 'deployed_sha=%s\n' "\$SHA" ;; esac
else
  echo 'deployed_sha=missing'
fi
SERVICE=\$(systemctl is-active aop-gunicorn 2>/dev/null || true)
case "\$SERVICE" in active|inactive|failed|activating|deactivating) printf 'service=%s\n' "\$SERVICE" ;; *) echo 'service=unknown' ;; esac
HEALTH_CODE=\$(curl -s -o /dev/null -w '%{http_code}' -m 5 -H 'X-Forwarded-Proto: https' http://127.0.0.1:8001/api/v1/health/ 2>/dev/null || true)
case "\$HEALTH_CODE" in [0-9][0-9][0-9]) printf 'health_http=%s\n' "\$HEALTH_CODE" ;; *) echo 'health_http=000' ;; esac
exit "\$DEPLOY_RC"
REMOTE
)
    remote_script "$APP_DIR" "$D" >"$RAW_DIR/deploy.txt" 2>&1
    RC=$?
    print_scalars "$RAW_DIR/deploy.txt"
    if [ "$RC" -ne 0 ]; then
      die "server deploy failed; raw updater output suppressed"
    fi
    summary "server deploy triggered (mode=deploy)"
    ;;

  *)
    die "unknown MODE '$MODE' (status|source|deploy)"
    ;;
esac

say "bootstrap finished"
