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

[ -n "$HOST" ] || die "no VPS host secret"
[ -n "$PRIVATE_KEY" ] || die "no ssh private key secret"

mkdir -p ~/.ssh && chmod 700 ~/.ssh
ssh-keyscan -p "$PORT" -T 15 "$HOST" > ~/.ssh/known_hosts 2>/dev/null || die "ssh-keyscan failed"
KEY_FILE="$(mktemp)"; printf '%s\n' "$PRIVATE_KEY" > "$KEY_FILE"; chmod 600 "$KEY_FILE"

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
    S=$(cat <<REMOTE
set -u
echo "@@ DEPLOYED_SHA"; cat "$APP_DIR/shared/deployed-sha" 2>&1
echo "@@ SOURCE_ENV"; cat "$APP_DIR/shared/deploy-source.env" 2>&1 || echo "(missing)"
echo "@@ STATUS"; bash "$APP_DIR/current/deploy/pull-latest.sh" --status 2>&1 | head -20
echo "@@ CHECK"; bash "$APP_DIR/current/deploy/pull-latest.sh" --check 2>&1 | tail -8
echo "@@ TIMER"; systemctl is-enabled aop-pull-latest.timer 2>&1; systemctl is-active aop-pull-latest.timer 2>&1
echo "@@ LAST_RUN"; journalctl -u aop-pull-latest.service -n 6 --no-pager 2>&1 | tail -6
echo "@@ HEALTH"; curl -fsS -m 5 -H 'X-Forwarded-Proto: https' http://127.0.0.1:8001/api/v1/health/ 2>&1 | head -c 300; echo
echo "@@ DONE"
REMOTE
)
    remote_script "$APP_DIR" "$S" | sed 's/^/     /'
    ;;

  source)
    note "writing $APP_DIR/shared/deploy-source.env"
    W=$(cat <<REMOTE
set -eu
F="$APP_DIR/shared/deploy-source.env"
T=\$(mktemp)
printf '# GitHub source for the server-side self-update (pull-latest.sh sources this file).\nREPO=%s\nBRANCH=%s\n' "$REPO_SLUG" "$BRANCH_NAME" > "\$T"
install -m 644 -o root -g root "\$T" "\$F"
rm -f "\$T"
echo "written:"; cat "\$F"
REMOTE
)
    remote_script "$APP_DIR" "$W" | sed 's/^/     /' || die "could not write deploy-source.env"

    say "verifying the server can reach $REPO_SLUG@$BRANCH_NAME"
    V=$(cat <<REMOTE
set -u
echo "@@ PANEL_API"
curl -fsS -m 15 "https://api.github.com/repos/$REPO_SLUG/commits/$BRANCH_NAME" 2>&1 | head -c 200; echo
echo "@@ CODELOAD"
curl -fsI --connect-timeout 10 --max-time 20 -o /dev/null -w 'http=%{http_code}\n' \\
  "https://codeload.github.com/$REPO_SLUG/tar.gz/refs/heads/$BRANCH_NAME" 2>&1
echo "@@ CHECK"
bash "$APP_DIR/current/deploy/pull-latest.sh" --check 2>&1 | tail -8
echo "@@ DONE"
REMOTE
)
    remote_script "$APP_DIR" "$V" | sed 's/^/     /'
    summary "deploy-source.env set to $REPO_SLUG@$BRANCH_NAME"
    ;;

  deploy)
    say "running pull-latest.sh --force (backup, migrate, restart, health, rollback)"
    D=$(cat <<REMOTE
set -u
bash "$APP_DIR/current/deploy/pull-latest.sh" --force 2>&1 | tail -60
echo "@@ DEPLOYED_SHA"; cat "$APP_DIR/shared/deployed-sha" 2>&1
echo "@@ SERVICE"; systemctl is-active aop-gunicorn 2>&1
echo "@@ HEALTH"; for i in 1 2 3 4 5 6 7 8 9 10; do
  H=\$(curl -fsS -m 5 -H 'X-Forwarded-Proto: https' http://127.0.0.1:8001/api/v1/health/ 2>/dev/null) && [ -n "\$H" ] && { echo "\$H" | head -c 300; break; }
  sleep 3
done
echo
echo "@@ DONE"
REMOTE
)
    remote_script "$APP_DIR" "$D" | sed 's/^/     /'
    summary "server deploy triggered (mode=deploy)"
    ;;

  *)
    die "unknown MODE '$MODE' (status|source|deploy)"
    ;;
esac

say "bootstrap finished"
