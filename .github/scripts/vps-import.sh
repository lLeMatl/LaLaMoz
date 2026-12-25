#!/usr/bin/env bash
# Import the LaLaMoz project tree from the VPS into this repository.
#
# Runs on a GitHub-hosted runner. Every credential comes from repository
# secrets; this script never prints a secret value, only secret *names* and
# non-sensitive diagnostics.
#
# Phases:
#   1. credential discovery (names + which candidate slots are set)
#   2. SSH connectivity (host key / fingerprint verification)
#   3. remote discovery (find the LaLaMoz tree, sizes, big files)
#   4. import decision (size guard, single unambiguous path)
#   5. transfer (tar over ssh, no rsync dependency)
#   6. commit + push to the current branch

set -uo pipefail

WORKDIR="${WORKDIR:-$PWD}"
IMPORT_DIR="${IMPORT_DIR:-/tmp/lalamoz-import}"
REMOTE_PATH_INPUT="${REMOTE_PATH_INPUT:-}"
BRANCH="${BRANCH:-}"
MAX_TOTAL_MB="${MAX_TOTAL_MB:-900}"
MAX_FILE_MB="${MAX_FILE_MB:-95}"

say()  { printf ':: %s\n' "$*"; }
note() { printf '   %s\n' "$*"; }
warn() { printf '!! %s\n' "$*"; }
die()  { printf '!! ERROR: %s\n' "$*" >&2; exit 1; }

# summary KEY VALUE - also surface a line in the GitHub run summary
summary() {
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ] && [ -w "${GITHUB_STEP_SUMMARY}" ]; then
    printf -- '- %s\n' "$*" >> "$GITHUB_STEP_SUMMARY"
  fi
}

# first_env VAR1 VAR2 ... -> value of the first non-empty variable
first_env() {
  local name
  for name in "$@"; do
    if [ -n "${!name:-}" ]; then
      printf '%s' "${!name}"
      return 0
    fi
  done
  return 1
}

# ---------------------------------------------------------------- phase 1
say "Phase 1 - credential discovery"

if [ -n "${SECRETS_JSON:-}" ]; then
  python3 - "$SECRETS_JSON" <<'PY'
import json, os, sys
raw = sys.argv[1]
try:
    data = json.loads(raw) if raw.strip() else {}
except Exception:
    data = {}
names = sorted(data)
print("   repository secret names:", ", ".join(names) if names else "(none visible)")
for slot, cands in {
    "host":        ["VPS_HOST", "VPS_HOSTNAME", "VPS_IP", "SSH_HOST"],
    "port":        ["VPS_SSH_PORT", "VPS_PORT", "SSH_PORT"],
    "user":        ["VPS_SSH_USER", "VPS_USER", "VPS_USERNAME", "SSH_USER"],
    "private_key": ["VPS_SSH_PRIVATE", "VPS_SSH_PRIVATE_KEY", "VPS_SSH_KEY",
                    "VPS_KEY", "SSH_PRIVATE_KEY", "VPS_SSH_KEY_PEM"],
    "password":    ["VPS_SSH_PASSWORD", "VPS_PASSWORD", "VPS_PASS", "SSH_PASSWORD"],
    "host_key":    ["VPS_SSH_PUBLIC", "VPS_SSH_HOST_KEY", "VPS_HOST_KEY", "VPS_SSH_PUBKEY"],
    "fingerprint": ["VPS_SSH_FINGERPRINT", "VPS_HOST_FINGERPRINTS", "VPS_FINGERPRINT",
                    "VPS_SSH_HOST_FINGERPRINT"],
    "path":        ["VPS_LALAMOZ_PATH", "LALAMOZ_PATH", "VPS_PROJECT_PATH", "VPS_PATH"],
}.items():
    hit = [c for c in cands if data.get(c)]
    print(f"   {slot:<12}: {hit[0] if hit else '(not found)'}")
PY
else
  warn "SECRETS_JSON was not provided to this step; relying on direct env mapping"
fi

# ---------------------------------------------------------------- phase 2
say "Phase 2 - SSH connectivity"

HOST="$(first_env VPS_HOST VPS_HOSTNAME VPS_IP SSH_HOST || true)"
PORT="$(first_env VPS_SSH_PORT VPS_PORT SSH_PORT || true)"; PORT="${PORT:-22}"
USER_NAME="$(first_env VPS_SSH_USER VPS_USER VPS_USERNAME SSH_USER || true)"; USER_NAME="${USER_NAME:-root}"
PRIVATE_KEY="$(first_env VPS_SSH_PRIVATE VPS_SSH_PRIVATE_KEY VPS_SSH_KEY VPS_KEY SSH_PRIVATE_KEY VPS_SSH_KEY_PEM || true)"
PASSWORD="$(first_env VPS_SSH_PASSWORD VPS_PASSWORD VPS_PASS SSH_PASSWORD || true)"
HOST_KEY="$(first_env VPS_SSH_PUBLIC VPS_SSH_HOST_KEY VPS_HOST_KEY VPS_SSH_PUBKEY || true)"
FINGERPRINT="$(first_env VPS_SSH_FINGERPRINT VPS_HOST_FINGERPRINTS VPS_FINGERPRINT VPS_SSH_HOST_FINGERPRINT || true)"
REMOTE_PATH="$(first_env VPS_LALAMOZ_PATH LALAMOZ_PATH VPS_PROJECT_PATH VPS_PATH || true)"
REMOTE_PATH="${REMOTE_PATH_INPUT:-$REMOTE_PATH}"

[ -n "$HOST" ] || die "no VPS host secret found (expected VPS_HOST)"
say "target: $USER_NAME@$HOST:$PORT"

mkdir -p ~/.ssh && chmod 700 ~/.ssh
KNOWN_HOSTS="$HOME/.ssh/known_hosts"
: > "$KNOWN_HOSTS"

SSH_OPTS=(
  -p "$PORT"
  -o ConnectTimeout=20
  -o ServerAliveInterval=15
  -o ServerAliveCountMax=4
  -o UserKnownHostsFile="$KNOWN_HOSTS"
  -o IdentitiesOnly=yes
  -o LogLevel=ERROR
)

if [ -n "$HOST_KEY" ]; then
  case "$HOST_KEY" in
    ssh-*|ecdsa-*|sk-*)
      printf '[%s]:%s %s\n' "$HOST" "$PORT" "$HOST_KEY" >> "$KNOWN_HOSTS"
      note "host key taken from secret (format validated)"
      ;;
    *)
      warn "host-key secret does not look like an ssh public key; falling back to keyscan"
      HOST_KEY=""
      ;;
  esac
fi

if [ ! -s "$KNOWN_HOSTS" ]; then
  note "no host key secret usable - scanning $HOST:$PORT"
  if ssh-keyscan -p "$PORT" -T 15 "$HOST" > /tmp/keyscan.txt 2>/tmp/keyscan.err; then
    if [ -s /tmp/keyscan.txt ]; then
      cat /tmp/keyscan.txt >> "$KNOWN_HOSTS"
      note "scanned host keys:"
      ssh-keygen -lf /tmp/keyscan.txt | sed 's/^/     /'
    else
      die "ssh-keyscan returned nothing (port $PORT filtered or unreachable)"
    fi
  else
    die "ssh-keyscan failed: $(tail -n 2 /tmp/keyscan.err | tr '\n' ' ')"
  fi
fi

if [ -n "$FINGERPRINT" ]; then
  if ssh-keygen -lf "$KNOWN_HOSTS" 2>/dev/null | grep -qi -- "$FINGERPRINT"; then
    note "host key fingerprint matches the expected secret"
  else
    die "host key fingerprint MISMATCH - refusing to connect"
  fi
fi

SSH_CMD=(ssh "${SSH_OPTS[@]}")
SCP_CMD=(scp -P "$PORT" -o ConnectTimeout=20 -o UserKnownHostsFile="$KNOWN_HOSTS" -o UserKnownHostsFile="$KNOWN_HOSTS" -o IdentitiesOnly=yes -o LogLevel=ERROR)

if [ -n "$PRIVATE_KEY" ]; then
  KEY_FILE="$(mktemp)"
  printf '%s\n' "$PRIVATE_KEY" > "$KEY_FILE"
  chmod 600 "$KEY_FILE"
  ssh-keygen -y -f "$KEY_FILE" > /tmp/key.pub 2>/dev/null || die "the private-key secret cannot be parsed by ssh-keygen"
  note "loaded private key ($(ssh-keygen -lf /tmp/key.pub | awk '{print $1" "substr($2,1,20)"..."}'))"
  SSH_OPTS+=(-i "$KEY_FILE" -o BatchMode=yes)
  SCP_CMD+=(-i "$KEY_FILE" -o BatchMode=yes)
  SSH_CMD=(ssh "${SSH_OPTS[@]}")
  rm -f /tmp/key.pub
elif [ -n "$PASSWORD" ]; then
  say "password auth requested - installing sshpass"
  (command -v sshpass >/dev/null 2>&1 || sudo apt-get install -y -qq sshpass >/dev/null 2>&1) \
    || die "could not install sshpass"
  SSH_OPTS+=(-o NumberOfPasswordPrompts=1 -o PreferredAuthentications=password,keyboard-interactive)
  SSH_CMD=(sshpass -e ssh "${SSH_OPTS[@]}")
  export SSHPASS="$PASSWORD"
else
  warn "neither a private key nor a password secret is present in this repository"
  SSH_TARGET="$USER_NAME@$HOST"
  PROBE_OUT="$("${SSH_CMD[@]}" -o BatchMode=yes -o PreferredAuthentications=none \
      -o PubkeyAuthentication=no "$SSH_TARGET" true 2>&1 | tr -d '\r' | tail -n 3)"
  note "server reply: ${PROBE_OUT:-<empty>}"
  METHODS="$(printf '%s' "$PROBE_OUT" | sed -n 's/.*Permission denied (\(.*\)).*/\1/p')"
  if [ -n "$METHODS" ]; then
    note "host is reachable on port $PORT and announces auth methods: $METHODS"
  else
    note "no auth-method banner captured (port filtered, sshd on another port, or TCP blocked)"
  fi
  summary "reachable: ${METHODS:-unknown}"
  die "missing login credential - add the SSH private key as VPS_SSH_PRIVATE (whose public half is in the VPS authorized_keys) or a password as VPS_SSH_PASSWORD"
fi

SSH_TARGET="$USER_NAME@$HOST"
run_remote() { "${SSH_CMD[@]}" "$SSH_TARGET" -- "$@"; }

if ! run_remote 'echo VPS_OK; whoami; hostname; uname -sr' > /tmp/ping.txt 2>/tmp/ping.err; then
  warn "ssh diagnostics: $(tr '\n' ' ' < /tmp/ping.err | tail -c 400)"
  die "SSH connection to $HOST:$PORT failed"
fi
grep -q VPS_OK /tmp/ping.txt || die "unexpected SSH banner output"
say "SSH works:"
sed 's/^/     /' /tmp/ping.txt
summary "SSH: connected as $USER_NAME@$HOST:$PORT"

# ---------------------------------------------------------------- phase 3
say "Phase 3 - remote discovery"

DISCOVERY=$(cat <<'REMOTE'
set -u
echo "@@ SUDO"
if [ "$(id -u)" = "0" ]; then echo "root=yes"; else echo "root=no"; fi
echo "@@ CANDIDATES"
{
  find / -xdev -maxdepth 6 -iname '*lalamoz*' -not -path '/proc/*' -not -path '/sys/*' \
       -not -path '/var/lib/docker/*' 2>/dev/null
  ls -d /opt/*/ /srv/*/ /var/www/*/ 2>/dev/null
} | sort -u | head -120
echo "@@ GITREPOS"
find / -xdev -maxdepth 6 -type d -name .git -not -path '/proc/*' -not -path '/sys/*' 2>/dev/null | head -40
echo "@@ DONE"
REMOTE
)

if ! printf '%s\n' "$DISCOVERY" | "${SSH_CMD[@]}" "$SSH_TARGET" -- bash -s > /tmp/discovery.txt 2>/tmp/discovery.err; then
  warn "ssh diagnostics: $(tr '\n' ' ' < /tmp/discovery.err | tail -c 400)"
  die "remote discovery failed"
fi
say "remote findings:"
sed 's/^/     /' /tmp/discovery.txt

CANDIDATES=$(awk '/^@@ CANDIDATES$/{f=1;next} /^@@ GITREPOS$/{f=0} f' /tmp/discovery.txt | sed '/^$/d')

if [ -z "$REMOTE_PATH" ]; then
  # prefer a directory whose name mentions lalamoz
  REMOTE_PATH="$(printf '%s\n' "$CANDIDATES" | grep -i lalamoz | grep -v '\.git$' | head -n 1 || true)"
fi
[ -n "$REMOTE_PATH" ] || die "could not locate the LaLaMoz tree on the VPS - pass remote_path (workflow input) explicitly"
say "selected remote path: $REMOTE_PATH"

STATS=$(cat <<REMOTE
set -u
P="$REMOTE_PATH"
[ -d "\$P" ] || { echo "MISSING"; exit 3; }
echo "@@ PATH"
readlink -f "\$P"
echo "@@ SIZE"
du -sm "\$P" 2>/dev/null | awk '{print \$1}'
echo "@@ COUNT"
find "\$P" -type f 2>/dev/null | wc -l
echo "@@ BIGFILES"
find "\$P" -type f -size +${MAX_FILE_MB}M -printf '%s %p\n' 2>/dev/null | sort -rn | head -20
echo "@@ TOPLEVEL"
ls -A "\$P" | head -40
echo "@@ SELFCHECK"
[ -e "\$P/.git" ] && echo "has_git=yes" || echo "has_git=no"
echo "@@ DONE"
REMOTE
)

if ! printf '%s\n' "$STATS" | "${SSH_CMD[@]}" "$SSH_TARGET" -- bash -s > /tmp/stats.txt 2>/tmp/stats.err; then
  warn "ssh diagnostics: $(tr '\n' ' ' < /tmp/stats.err | tail -c 400)"
  die "remote path '$REMOTE_PATH' is not usable on the VPS"
fi
say "remote tree stats:"
sed 's/^/     /' /tmp/stats.txt

TOTAL_MB=$(awk '/^@@ SIZE$/{getline; print; exit}' /tmp/stats.txt)
TOTAL_MB="${TOTAL_MB:-0}"
summary "remote path: $REMOTE_PATH (${TOTAL_MB} MB)"
say "total size: ${TOTAL_MB} MB (guard: ${MAX_TOTAL_MB} MB, per-file guard: ${MAX_FILE_MB} MB)"

if [ "$TOTAL_MB" -gt "$MAX_TOTAL_MB" ] 2>/dev/null; then
  die "tree is ${TOTAL_MB} MB, above the ${MAX_TOTAL_MB} MB guard - raise MAX_TOTAL_MB deliberately if this is intended"
fi
if awk '/^@@ BIGFILES$/{f=1;next} /^@@ TOPLEVEL$/{f=0} f' /tmp/stats.txt | grep -q '[0-9]'; then
  warn "files larger than ${MAX_FILE_MB} MB exist and are listed above - GitHub rejects files over 100 MB"
fi

# ---------------------------------------------------------------- phase 4
say "Phase 4 - transfer"

rm -rf "$IMPORT_DIR" && mkdir -p "$IMPORT_DIR"

REMOTE_TAR="cd '$REMOTE_PATH' && tar -cf - \
  --exclude=./.git --exclude=./.github --exclude=./node_modules --exclude=./venv \
  --exclude=./.venv --exclude=./__pycache__ --exclude=./.next --exclude=./dist \
  --exclude=./build --exclude=./.cache --exclude=./.turbo --exclude=./.pytest_cache \
  --exclude=*.log ."

if ! "${SSH_CMD[@]}" "$SSH_TARGET" -- "$REMOTE_TAR" | tar -xf - -C "$IMPORT_DIR" 2>/tmp/tar.err; then
  warn "tar diagnostics: $(tr '\n' ' ' < /tmp/tar.err | tail -c 400)"
  die "transfer failed"
fi

FILE_COUNT=$(find "$IMPORT_DIR" -type f | wc -l)
IMPORT_MB=$(du -sm "$IMPORT_DIR" | awk '{print $1}')
say "received ${FILE_COUNT} files, ${IMPORT_MB} MB"
[ "$FILE_COUNT" -gt 0 ] || die "transfer produced no files"

# ---------------------------------------------------------------- phase 5
say "Phase 5 - merge into the working tree"

cd "$WORKDIR" || die "cannot cd to $WORKDIR"

# keep files the repository itself needs for the import pipeline
KEEP_DIR="$(mktemp -d)"
cp -a .github "$KEEP_DIR/" 2>/dev/null || true

shopt -s dotglob nullglob
for entry in "$IMPORT_DIR"/*; do
  base="$(basename "$entry")"
  case "$base" in
    .git) continue ;;
  esac
  rm -rf "./$base"
  cp -a "$entry" "./$base"
done
shopt -u dotglob nullglob

if [ -d "$KEEP_DIR/.github" ]; then
  cp -a "$KEEP_DIR/.github/." ./.github/ 2>/dev/null || true
fi

git config user.name  "${GIT_AUTHOR_NAME:-lalamoz-import-bot}"
git config user.email "${GIT_AUTHOR_EMAIL:-lalamoz-import-bot@users.noreply.github.com}"

say "working tree status:"
git status --short | head -60
CHANGED=$(git status --porcelain | wc -l)
say "changed entries: $CHANGED"

if [ "$CHANGED" -eq 0 ]; then
  say "nothing to import - repository already matches the VPS tree"
  exit 0
fi

git add -A
git commit -q -m "Import LaLaMoz files from the VPS (${FILE_COUNT} files, ${IMPORT_MB} MB)" \
  -m "Source: ${REMOTE_PATH} on the VPS, imported by the vps-import workflow."
say "commit created: $(git rev-parse --short HEAD)"

TARGET_BRANCH="${BRANCH:-$(git rev-parse --abbrev-ref HEAD)}"
say "pushing to origin/${TARGET_BRANCH}"
git push origin "HEAD:refs/heads/${TARGET_BRANCH}" || die "push failed"
summary "imported ${FILE_COUNT} files (${IMPORT_MB} MB) onto ${TARGET_BRANCH}"
say "import complete"
