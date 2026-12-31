#!/usr/bin/env bash
# Read-only audit of the VPS: SSH identity/keys, deploy layout, services and
# code parity between the deployed release, the source copy on the server and
# this repository. Prints no secret values.
set -uo pipefail
set +x
# Audit captures may contain request URLs, unit files, or other sensitive data.
# Keep them private and do not print raw remote sections.
umask 077
CAPTURE_DIR=$(mktemp -d)
trap 'rm -rf "$CAPTURE_DIR"' EXIT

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

HOST="$(first_env VPS_HOST VPS_HOSTNAME VPS_IP SSH_HOST || true)"
PORT="$(first_env VPS_SSH_PORT VPS_PORT SSH_PORT || true)"; PORT="${PORT:-22}"
USER_NAME="$(first_env VPS_SSH_USER VPS_USER VPS_USERNAME SSH_USER || true)"; USER_NAME="${USER_NAME:-root}"
PRIVATE_KEY="$(first_env VPS_SSH_PRIVATE VPS_SSH_PRIVATE_KEY VPS_SSH_KEY VPS_KEY SSH_PRIVATE_KEY VPS_SSH_KEY_PEM || true)"
HOST_KEY_SECRET="$(first_env VPS_SSH_HOST_KEY VPS_HOST_KEY || true)"
FP_SECRET="$(printf '%s\n' "${VPS_SSH_FINGERPRINT:-}" "${VPS_FINGERPRINT:-}" "${VPS_SSH_HOST_FINGERPRINT:-}")"
FPS_SECRET="${VPS_HOST_FINGERPRINTS:-}"
APP_DIR="$(first_env VPS_APP_DIR VPS_APP_PATH VPS_LALAMOZ_PATH LALAMOZ_PATH || true)"; APP_DIR="${APP_DIR:-/opt/aop}"
SRC_DIR="$(first_env VPS_SOURCE_DIR || true)"; SRC_DIR="${SRC_DIR:-/root/z/LaLaMoz-main}"
[[ "$APP_DIR" =~ ^/[A-Za-z0-9_./-]+$ && "$APP_DIR" != *..* ]] || die "invalid VPS app path"
[[ "$SRC_DIR" =~ ^/[A-Za-z0-9_./-]+$ && "$SRC_DIR" != *..* ]] || die "invalid VPS source path"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

[ -n "$HOST" ] || die "no VPS host secret"
[ -n "$PRIVATE_KEY" ] || die "no ssh private key secret"

mkdir -p ~/.ssh && chmod 700 ~/.ssh
KNOWN_HOSTS="$HOME/.ssh/known_hosts"
SSH_HOST_KEY="$HOST_KEY_SECRET"
SSH_HOST_FINGERPRINTS="$(printf '%s\n%s' "$FPS_SECRET" "$FP_SECRET" | tr ',;' '\n\n')"
export SSH_HOST_KEY SSH_HOST_FINGERPRINTS
bash "$REPO_ROOT/deploy/ssh-host-key.sh" "$HOST" "$PORT" "$KNOWN_HOSTS" \
  || die "SSH host pinning failed; configure a real host key or VPS_HOST_FINGERPRINTS"

KEY_FILE="$CAPTURE_DIR/login_key"; printf '%s\n' "$PRIVATE_KEY" > "$KEY_FILE"; chmod 600 "$KEY_FILE"
ssh-keygen -y -f "$KEY_FILE" > $CAPTURE_DIR/login_key.pub 2>/dev/null || die "private key is not parseable"

SSH_CMD=(ssh -p "$PORT" -o ConnectTimeout=20 -o UserKnownHostsFile="$KNOWN_HOSTS"
         -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes -o LogLevel=ERROR -i "$KEY_FILE")
SSH_TARGET="$USER_NAME@$HOST"
remote() { "${SSH_CMD[@]}" "$SSH_TARGET" -- "$@"; }
remote_script() { printf '%s\n' "$2" | "${SSH_CMD[@]}" "$SSH_TARGET" -- bash -s -- "$1"; }

remote 'echo AUDIT_OK; id -un; hostname' >/dev/null 2>&1 || die "SSH failed"
say "connected as $USER_NAME@$HOST:$PORT"

# =====================================================================
say "1) SSH keys and fingerprints"

remote "for f in /etc/ssh/ssh_host_*_key.pub; do echo \"HOSTKEY \$f \$(cat \$f)\"; done" > $CAPTURE_DIR/vps_hostkeys.txt 2>/dev/null
remote 'cat /root/lalamoz_github_deploy.pub 2>/dev/null | sed "s|^|DEPLOYKEY |"' > $CAPTURE_DIR/vps_deploykey.txt 2>/dev/null
remote 'cat /home/aopdeploy/.ssh/authorized_keys 2>/dev/null | sed "s|^|AOPDEPLOY |"' > $CAPTURE_DIR/vps_aopdeploy.txt 2>/dev/null
remote 'cat /root/.ssh/authorized_keys 2>/dev/null | sed "s|^|ROOTAK |"' > $CAPTURE_DIR/vps_rootak.txt 2>/dev/null

mat() { awk '{print $2}' <<<"$1"; }   # key material (base64) of a pubkey line

say "live host keys (public, safe to show):"
ssh-keygen -lf "$KNOWN_HOSTS" | sed 's/^/     /'
say "host keys from /etc/ssh on the server:"
sed 's/^HOSTKEY [^ ]* //' $CAPTURE_DIR/vps_hostkeys.txt 2>/dev/null | grep -v '^$' | ssh-keygen -lf - 2>/dev/null | sed 's/^/     /' || note "(none readable)"

LOGIN_PUB="$(cat $CAPTURE_DIR/login_key.pub 2>/dev/null)"
LOGIN_FP_SHA="$(printf '%s\n' "$LOGIN_PUB" | ssh-keygen -lf - 2>/dev/null | awk '{print $2}')"
LOGIN_FP_MD5="$(printf '%s\n' "$LOGIN_PUB" | ssh-keygen -E md5 -lf - 2>/dev/null | awk '{print $2}')"
note "login key (VPS_SSH_KEY) fingerprint: $LOGIN_FP_SHA"

DEPLOY_PUB="$(sed -n 's/^DEPLOYKEY //p' $CAPTURE_DIR/vps_deploykey.txt 2>/dev/null | head -1)"
if [ -n "$DEPLOY_PUB" ]; then
  note "server deploy pubkey /root/lalamoz_github_deploy.pub: $(printf '%s\n' "$DEPLOY_PUB" | ssh-keygen -lf - 2>/dev/null | awk '{print $2}')"
fi

cmp_pub() { # label candidate
  [ -n "$1" ] && [ -n "$2" ] || { echo "     $3: (missing value)"; return; }
  if [ "$(mat "$1")" = "$(mat "$2")" ]; then echo "     $3: MATCH"
  else echo "     $3: no"; fi
}

say "does the configured VPS_SSH_HOST_KEY match any known public key?"
if [ -n "$HOST_KEY_SECRET" ]; then
  cmp_pub "$HOST_KEY_SECRET" "$LOGIN_PUB" "-> the login key (VPS_SSH_KEY)"
  cmp_pub "$HOST_KEY_SECRET" "$DEPLOY_PUB" "-> /root/lalamoz_github_deploy.pub"
  while IFS= read -r hl; do
    [ -n "$hl" ] || continue
    cmp_pub "$HOST_KEY_SECRET" "$hl" "-> a server host key"
  done < <(sed -n 's/^HOSTKEY [^ ]* //p' $CAPTURE_DIR/vps_hostkeys.txt 2>/dev/null)
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    cmp_pub "$HOST_KEY_SECRET" "${line#* }" "-> an aopdeploy authorized_keys entry"
  done < <(sed 's/^AOPDEPLOY //' $CAPTURE_DIR/vps_aopdeploy.txt 2>/dev/null)
else
  note "VPS_SSH_HOST_KEY is empty; fingerprint pinning was used instead"
fi

# collect every known public key with a label, then match the fingerprint secrets
: > $CAPTURE_DIR/allkeys.txt
{ sed -n 's/^HOSTKEY [^ ]* //p' $CAPTURE_DIR/vps_hostkeys.txt 2>/dev/null | sed 's/^/server-host-key /'
  [ -n "$DEPLOY_PUB" ] && printf 'server-deploy-key %s\n' "$DEPLOY_PUB"
  [ -n "$LOGIN_PUB" ] && printf 'login-key(VPS_SSH_KEY) %s\n' "$LOGIN_PUB"
  sed 's/^AOPDEPLOY //' $CAPTURE_DIR/vps_aopdeploy.txt 2>/dev/null | sed 's/^/aopdeploy-authorized_key /'
} >> $CAPTURE_DIR/allkeys.txt

fp_of() { ssh-keygen -E "$2" -lf - 2>/dev/null <<<"$1" | awk '{print $2}'; }

say "which key do the fingerprint secrets describe?"
LIVE_FPS="$(ssh-keygen -lf "$KNOWN_HOSTS" 2>/dev/null | awk '{print $2}')"
FP_ALL="$(printf '%s\n%s' "${FPS_SECRET:-}" "${FP_SECRET:-}")"
M=0; C=0
while IFS= read -r fp; do
  fp="$(printf '%s' "$fp" | tr -d '[:space:]')"
  [ -n "$fp" ] || continue
  C=$((C+1))
  if printf '%s\n' "$LIVE_FPS" | grep -qxF -- "$fp"; then
    M=$((M+1)); note "fingerprint secret matches a live host key: $(printf '%s' "$fp" | cut -c1-24)…"
  fi
done < <(printf '%s' "$FP_ALL" | tr ',;' '\n\n')
note "fingerprint secrets: $M of $C entries match a live host key"
while read -r label key; do
  [ -n "$key" ] || continue
  sha="$(fp_of "$key" sha256)"; md5="$(fp_of "$key" md5)"
  [ -n "$FP_SECRET" ] && { [ "$FP_SECRET" = "$sha" ] && note "VPS_SSH_FINGERPRINT = $label (sha256)"; [ "$FP_SECRET" = "$md5" ] && note "VPS_SSH_FINGERPRINT = $label (md5)"; }
  if [ -n "$FPS_SECRET" ]; then
    [ "$FPS_SECRET" = "$sha" ] && note "VPS_HOST_FINGERPRINTS = $label (sha256)"
    [ "$FPS_SECRET" = "$md5" ] && note "VPS_HOST_FINGERPRINTS = $label (md5)"
    if printf '%s' "$FPS_SECRET" | grep -qF "$sha"; then note "VPS_HOST_FINGERPRINTS contains $label (sha256)"; fi
    if printf '%s' "$FPS_SECRET" | grep -qF "$md5"; then note "VPS_HOST_FINGERPRINTS contains $label (md5)"; fi
  fi
done < $CAPTURE_DIR/allkeys.txt
note "(no line above = the fingerprint secret matches none of these keys)"

# =====================================================================
say "2) deploy layout and services"
LAYOUT=$(cat <<REMOTE
set -u
echo "@@ APPDIR"; ls -la "$APP_DIR" 2>&1 | head -20
echo "@@ CURRENT"; readlink -f "$APP_DIR/current" 2>&1
echo "@@ RELEASES"; ls -1 "$APP_DIR/releases" 2>/dev/null | tail -6; echo "count=\$(ls -1 "$APP_DIR/releases" 2>/dev/null | wc -l)"
echo "@@ SHARED"; ls -la "$APP_DIR/shared" 2>&1 | head -15
echo "@@ INCOMING"; ls -la "$APP_DIR/incoming" 2>&1 | head -5
echo "@@ USERS"; id aop 2>&1; id aopdeploy 2>&1; grep -c . /home/aopdeploy/.ssh/authorized_keys 2>/dev/null || echo 0
echo "@@ SUDOERS"; ls -l /etc/sudoers.d/ 2>&1 | head -10; cat /etc/sudoers.d/aop-deploy 2>/dev/null | grep -v '^#'
echo "@@ SERVICES"; systemctl is-active aop-gunicorn nginx postgresql 2>&1
echo "@@ TIMERS"; systemctl list-timers --all 2>/dev/null | grep -iE 'aop|lalamoz' | head -5
echo "@@ LISTEN"; ss -ltnp 2>/dev/null | grep -E ':(22|80|443|5432|8000|9000) ' | head -10
echo "@@ VERSIONS"; python3 -V 2>&1; "$APP_DIR/venv/bin/python" -V 2>&1; nginx -v 2>&1; psql --version 2>&1
echo "@@ NGINXROOT"; grep -rhE 'root |server_name ' /etc/nginx/sites-enabled/ 2>/dev/null | head -8
echo "@@ ENVKEYS"; sed -n 's/^\([A-Z_]*\)=.*/\1/p' "$APP_DIR/shared/.env" 2>/dev/null | tr '\n' ' '; echo
echo "@@ HEALTH"; curl -sS -o /dev/null -w 'health_http=%{http_code}\n' -m 5 http://127.0.0.1/api/v1/health/ 2>/dev/null || echo 'health_http=000'
echo "@@ DONE"
REMOTE
)
if remote_script "$APP_DIR" "$LAYOUT" > $CAPTURE_DIR/layout.txt 2>&1; then
  note "layout probe completed; raw remote layout output suppressed"
else
  warn "layout probe failed; raw remote layout output suppressed"
fi

# =====================================================================
say "3) .github inventory on the server"
GH=$(cat <<REMOTE
set -u
for D in "$APP_DIR/current" "$SRC_DIR"; do
  echo "@@ TREE \$D"
  [ -d "\$D/.github" ] || { echo "   (no .github)"; continue; }
  find "\$D/.github" -type f | sort | while read -r f; do
    printf '   %8s %s\n' "\$(stat -c%s "\$f")" "\${f#\$D/}"
  done
  echo "@@ TRIGGERS \$D"
  find "\$D/.github/workflows" -name '*.yml' 2>/dev/null | sort | while read -r f; do
    echo "   --- \${f#\$D/}"
    grep -nE '^(on:|  (push|pull_request|workflow_dispatch|schedule|release):|    branches:|      - )' "\$f" 2>/dev/null | head -8 | sed 's/^/     /'
  done
done
echo "@@ DONE"
REMOTE
)
if remote_script "" "$GH" > $CAPTURE_DIR/ghinventory.txt 2>&1; then
  note "GitHub inventory probe completed; raw remote output suppressed"
else
  warn "GitHub inventory probe failed; raw remote output suppressed"
fi

# =====================================================================
say "4) code parity (deployed release vs server source copy vs this repo)"

manifest_remote() {
  cat <<REMOTE
set -u
D="$1"
[ -d "\$D" ] || { echo "MISSING"; exit 0; }
cd "\$D" || exit 0
find . -type f \
  -not -path './.git/*' -not -path './venv/*' -not -path './node_modules/*' \
  -not -path './static/*' -not -path './media/*' -not -path './backend/staticfiles/*' \
  -not -path '*/__pycache__/*' -not -name '*.pyc' -not -path './.cache/*' \
  -not \( -name '.env' -o \( -name '.env.*' -not -name '.env.example' \) \) \
  -not \( -name '*.env' -o \( -name '*.env.*' -not -name '.env.example' \) \) \
  -not \( -name '*secret*' -not -path '*/deploy/ci/secret_inventory.py' \) \
  -not -name '*credential*' \
  -not -name '*.pem' -not -name '*.key' -not -name '*.p12' -not -name '*.pfx' -not -name 'id_rsa*' \
  -not -name 'id_ed25519*' -not -name 'id_ecdsa*' -not -name 'id_dsa*' \
  -not -name 'authorized_keys' -not -name '*.cookie' -not -name '*.log' -not -name '*.sqlite*' \
  -not -name '*.db*' -not -name '*.dump' -not -name '*.bak' -not -name '*.old' -not -name '*.save' \
  -not -path './.ssh/*' -not -path './shared/requests/*' -not -path './env-backups/*' \
  2>/dev/null | sort | xargs -r sha256sum 2>/dev/null
REMOTE
}

remote_script "$APP_DIR/current" "$(manifest_remote "$APP_DIR/current")" > $CAPTURE_DIR/man_deployed.txt 2>/dev/null
remote_script "$SRC_DIR" "$(manifest_remote "$SRC_DIR")" > $CAPTURE_DIR/man_source.txt 2>/dev/null

( cd "$REPO_ROOT" 2>/dev/null || cd "$PWD"
  find . -type f -not -path './.git/*' -not -path './node_modules/*' \
    -not -path './venv/*' -not -path './.venv/*' -not -path './.cache/*' \
    -not \( -name '.env' -o \( -name '.env.*' -not -name '.env.example' \) \) \
    -not \( -name '*.env' -o \( -name '*.env.*' -not -name '.env.example' \) \) \
    -not \( -name '*secret*' -not -path '*/deploy/ci/secret_inventory.py' \) \
    -not -name '*credential*' \
    -not -name '*.pem' -not -name '*.key' -not -name '*.p12' -not -name '*.pfx' -not -name 'id_rsa*' \
    -not -name 'id_ed25519*' -not -name 'id_ecdsa*' -not -name 'id_dsa*' \
    -not -name 'authorized_keys' -not -name '*.cookie' -not -name '*.log' -not -name '*.sqlite*' \
    -not -name '*.db*' -not -name '*.dump' -not -name '*.bak' -not -name '*.old' -not -name '*.save' \
    -not -path './.ssh/*' -not -path './shared/requests/*' -not -path './env-backups/*' 2>/dev/null | sed 's|^\./||' | sort | xargs -r sha256sum 2>/dev/null ) > $CAPTURE_DIR/man_repo.txt

count_manifest() { grep -c '^[0-9a-f]' "$1" 2>/dev/null || echo 0; }
say "file counts: repo=$(count_manifest $CAPTURE_DIR/man_repo.txt) deployed=$(count_manifest $CAPTURE_DIR/man_deployed.txt) server-source=$(count_manifest $CAPTURE_DIR/man_source.txt)"

compare() { # name manifestA manifestB
  local name="$1" a="$2" b="$3"
  awk '{h=$1; $1=""; sub(/^[ \t]+/,""); sub(/^\.\//,""); print $0"\t"h}' "$a" 2>/dev/null | sort > $CAPTURE_DIR/cmp_a.txt
  awk '{h=$1; $1=""; sub(/^[ \t]+/,""); sub(/^\.\//,""); print $0"\t"h}' "$b" 2>/dev/null | sort > $CAPTURE_DIR/cmp_b.txt
  local only_a only_b diff
  only_a=$(comm -23 <(cut -f1 $CAPTURE_DIR/cmp_a.txt) <(cut -f1 $CAPTURE_DIR/cmp_b.txt) | wc -l)
  only_b=$(comm -13 <(cut -f1 $CAPTURE_DIR/cmp_a.txt) <(cut -f1 $CAPTURE_DIR/cmp_b.txt) | wc -l)
  diff=$(join -t $'\t' $CAPTURE_DIR/cmp_a.txt $CAPTURE_DIR/cmp_b.txt 2>/dev/null | awk -F'\t' '$2!=$3' | wc -l)
  say "$name: only-in-first=$only_a only-in-second=$only_b content-differs=$diff"
  summary "$name: +$only_a -$only_b ~$diff"
  note "raw file lists suppressed"
}

compare "repo-vs-deployed" $CAPTURE_DIR/man_repo.txt $CAPTURE_DIR/man_deployed.txt
compare "repo-vs-server-source" $CAPTURE_DIR/man_repo.txt $CAPTURE_DIR/man_source.txt
compare "deployed-vs-server-source" $CAPTURE_DIR/man_deployed.txt $CAPTURE_DIR/man_source.txt


# =====================================================================
say "5) how the server pulls code today"
PULL=$(cat <<REMOTE
set -u
echo "@@ UNIT"
systemctl cat aop-pull-latest.service 2>&1 | head -40
echo "@@ TIMER"
systemctl cat aop-pull-latest.timer 2>&1 | head -15
echo "@@ LAST"
systemctl status aop-pull-latest.service --no-pager 2>&1 | tail -8
echo "@@ JOURNAL"
journalctl -u aop-pull-latest.service -n 25 --no-pager 2>&1 | tail -25
echo "@@ DEPLOYED_SHA"
cat "$APP_DIR/shared/deployed-sha" 2>&1
echo "@@ GITREPOS"
find / -xdev -maxdepth 5 -name '.git' -type d -not -path '/proc/*' -not -path '/var/lib/*' 2>/dev/null | head -20 | while read -r g; do
  echo "   repo: \${g%/.git}"
  git -C "\${g%/.git}" remote -v 2>/dev/null | head -2 | sed 's/^/     /'
  git -C "\${g%/.git}" -c safe.directory='*' log -1 --format='     head: %h %s (%ci)' 2>/dev/null
done
echo "@@ CRON"
crontab -l 2>/dev/null | grep -vE '^#' | head -10
ls /etc/cron.d/ 2>/dev/null | head -10
echo "@@ DONE"
REMOTE
)
if remote_script "$APP_DIR" "$PULL" > $CAPTURE_DIR/pull.txt 2>&1; then
  note "pull configuration probe completed; raw unit/journal/cron output suppressed"
else
  warn "pull configuration probe failed; raw unit/journal/cron output suppressed"
fi

say "6) what the deployed release contains beyond the source copy"
EXTRA=$(cat <<REMOTE
set -u
cd "$APP_DIR/current" || exit 0
echo "@@ BYTOPDIR"
find . -type f -not -path './.git/*' -not -path './venv/*' -not -path './static/*' \
  -not -path './media/*' -not -path '*/__pycache__/*' 2>/dev/null \
  | awk -F/ '{print $2}' | sort | uniq -c | sort -rn | head -25
echo "@@ BIGGEST"
find . -type f -not -path './venv/*' -printf '%s %p\n' 2>/dev/null | sort -rn | head -10
echo "@@ DIRS_MISSING_IN_SOURCE"
for d in $(cd "$APP_DIR/current" && find . -maxdepth 1 -type d | sed 's|^\./||' | grep -v '^\.$'); do
  [ -e "$SRC_DIR/\$d" ] || echo "   only-in-deployed-dir: \$d"
done
echo "@@ DONE"
REMOTE
)
if remote_script "$APP_DIR/current" "$EXTRA" > $CAPTURE_DIR/extra.txt 2>&1; then
  note "release inventory probe completed; raw file listing suppressed"
else
  warn "release inventory probe failed; raw file listing suppressed"
fi

say "audit complete"
