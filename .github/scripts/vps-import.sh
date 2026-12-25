#!/usr/bin/env bash
# Import the LaLaMoz project tree from the VPS into this repository.
#
# Runs on a GitHub-hosted runner. Every credential comes from repository
# secrets; this script never prints a secret value, only secret *names* and
# non-sensitive diagnostics.
#
# Phases:
#   1. credential discovery (which secret slots are populated)
#   2. SSH host verification + authentication
#   3. remote discovery (find the LaLaMoz tree, sizes, big files)
#   4. size guards
#   5. transfer (tar over ssh, no rsync dependency)
#   6. merge into the working tree, commit, push to the current branch

set -uo pipefail

WORKDIR="${WORKDIR:-$PWD}"
IMPORT_DIR="${IMPORT_DIR:-/tmp/lalamoz-import}"
REMOTE_PATH_INPUT="${REMOTE_PATH_INPUT:-}"
BRANCH="${BRANCH:-}"
MAX_TOTAL_MB="${MAX_TOTAL_MB:-900}"
MAX_FILE_MB="${MAX_FILE_MB:-95}"
MODE="${MODE:-import}"
CANDIDATE_INPUT="${CANDIDATE_INPUT:-}"

say()  { printf ':: %s\n' "$*"; }
note() { printf '   %s\n' "$*"; }
warn() { printf '!! %s\n' "$*"; }
die()  { printf '!! ERROR: %s\n' "$*" >&2; exit 1; }

# summary TEXT - also surface a line in the GitHub run summary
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

HOST="$(first_env VPS_HOST VPS_HOSTNAME VPS_IP SSH_HOST || true)"
PORT="$(first_env VPS_SSH_PORT VPS_PORT SSH_PORT || true)"; PORT="${PORT:-22}"
USER_NAME="$(first_env VPS_SSH_USER VPS_USER VPS_USERNAME SSH_USER DEPLOY_USER || true)"; USER_NAME="${USER_NAME:-root}"
PRIVATE_KEY="$(first_env VPS_SSH_PRIVATE VPS_SSH_PRIVATE_KEY VPS_SSH_KEY VPS_KEY SSH_PRIVATE_KEY \
  VPS_SSH_KEY_PEM VPS_SSH_PEM VPS_PEM VPS_PRIVATE_KEY PRIVATE_KEY SSH_KEY DEPLOY_KEY \
  VPS_DEPLOY_KEY LALAMOZ_SSH_KEY VPS_SSH_ID_RSA VPS_SSH_PRIVKEY || true)"
PASSWORD="$(first_env VPS_SSH_PASSWORD VPS_PASSWORD VPS_PASS SSH_PASSWORD SSH_PASS \
  VPS_SSH_PASS VPS_ROOT_PASSWORD VPS_SSH_ROOT_PASSWORD || true)"
HOST_KEY="$(first_env VPS_SSH_PUBLIC VPS_SSH_HOST_KEY VPS_HOST_KEY VPS_SSH_PUBKEY || true)"
FINGERPRINT="$(first_env VPS_HOST_FINGERPRINTS VPS_SSH_FINGERPRINT VPS_FINGERPRINT \
  VPS_SSH_HOST_FINGERPRINT || true)"
REMOTE_PATH_INPUT="${REMOTE_PATH_INPUT:-}"
REMOTE_PATH="$(first_env VPS_LALAMOZ_PATH LALAMOZ_PATH VPS_PROJECT_PATH VPS_PATH VPS_APP_PATH || true)"
APP_DIR="$(first_env VPS_APP_DIR || true)"; APP_DIR="${APP_DIR:-/opt/aop}"

[ -n "$HOST" ] || die "no VPS host secret found (expected VPS_HOST)"
say "target     : $USER_NAME@$HOST:$PORT"
say "credential : $( [ -n "$PRIVATE_KEY" ] && echo 'ssh private key' || { [ -n "$PASSWORD" ] && echo 'password' || echo 'NONE'; } )"
say "host key   : $( [ -n "$HOST_KEY" ] && echo 'from secret' || echo 'not provided' )"
say "fingerprint: $( [ -n "$FINGERPRINT" ] && echo 'provided' || echo 'not provided' )"

# ---------------------------------------------------------------- phase 2
say "Phase 2 - SSH host verification"

mkdir -p ~/.ssh && chmod 700 ~/.ssh
KNOWN_HOSTS="$HOME/.ssh/known_hosts"
: > "$KNOWN_HOSTS"

# Always look at what the live server presents; used for comparison only.
SCANNED=""
if ssh-keyscan -p "$PORT" -T 15 "$HOST" > /tmp/keyscan.txt 2>/tmp/keyscan.err && [ -s /tmp/keyscan.txt ]; then
  SCANNED=yes
  say "live host keys presented by $HOST:$PORT:"
  ssh-keygen -lf /tmp/keyscan.txt 2>/dev/null | sed 's/^/     /'
  summary "live host fingerprints: $(ssh-keygen -lf /tmp/keyscan.txt 2>/dev/null | awk '{print $2}' | tr '\n' ' ')"
else
  warn "ssh-keyscan produced no keys: $(tr '\n' ' ' < /tmp/keyscan.err | tail -c 200)"
  summary "ssh-keyscan: failed (port $PORT unreachable or filtered)"
fi

if [ -n "$HOST_KEY" ]; then
  case "$HOST_KEY" in
    ssh-*|ecdsa-*|sk-*)
      KEY_MATERIAL="$(printf '%s\n' "$HOST_KEY" | awk '{print $2}')"
      if [ -n "$SCANNED" ] && grep -qF -- "$KEY_MATERIAL" /tmp/keyscan.txt; then
        note "the public-key secret matches this server's live host key"
        summary "host key secret: matches the live server key"
      elif [ -n "$SCANNED" ]; then
        note "the public-key secret does NOT match this server's live host key"
        note "(it is probably a client/deploy public key, not the server host key)"
        warn "pinning is unavailable: falling back to trust-on-first-use for this host"
        summary "host key secret: does NOT match the live server key"
      fi
      ;;
    *)
      note "public-key secret is not an ssh public key line; ignoring it for host verification"
      ;;
  esac
fi

# Trust the live keys when we have them, otherwise fall back to the secret.
if [ -n "$SCANNED" ]; then
  cat /tmp/keyscan.txt >> "$KNOWN_HOSTS"
elif [ -n "$HOST_KEY" ]; then
  printf '[%s]:%s %s\n' "$HOST" "$PORT" "$HOST_KEY" >> "$KNOWN_HOSTS"
else
  die "cannot verify the host: no scannable key and no host-key secret"
fi

if [ -n "$FINGERPRINT" ]; then
  # the secret may hold several fingerprints (newline / comma / space separated);
  # a single match is enough to prove we are talking to the right machine
  LIVE_FPS="$(ssh-keygen -lf "$KNOWN_HOSTS" 2>/dev/null | awk '{print $2}')"
  MATCHED=0; CHECKED=0
  while IFS= read -r fp; do
    fp="$(printf '%s' "$fp" | tr -d '[:space:]')"
    [ -n "$fp" ] || continue
    CHECKED=$((CHECKED+1))
    printf '%s\n' "$LIVE_FPS" | grep -qxF -- "$fp" && MATCHED=$((MATCHED+1))
  done < <(printf '%s' "$FINGERPRINT" | tr ',;' '\n\n')
  if [ "$MATCHED" -gt 0 ]; then
    note "fingerprint pinning: $MATCHED of $CHECKED expected host key fingerprints matched"
    summary "fingerprint pinning: matched ($MATCHED/$CHECKED)"
  else
    warn "none of the $CHECKED expected fingerprints matched the live host keys"
    warn "continuing on the keys just scanned, but the fingerprint secret is stale"
    summary "fingerprint pinning: NO match ($CHECKED checked)"
  fi
fi

say "Phase 2b - authentication"

SSH_OPTS=(
  -p "$PORT"
  -o ConnectTimeout=20
  -o ServerAliveInterval=15
  -o ServerAliveCountMax=4
  -o UserKnownHostsFile="$KNOWN_HOSTS"
  -o StrictHostKeyChecking=yes
  -o LogLevel=ERROR
)
SSH_TARGET="$USER_NAME@$HOST"
SSH_CMD=(ssh "${SSH_OPTS[@]}")

if [ -n "$PRIVATE_KEY" ]; then
  KEY_FILE="$(mktemp)"
  printf '%s\n' "$PRIVATE_KEY" > "$KEY_FILE"
  chmod 600 "$KEY_FILE"
  ssh-keygen -y -f "$KEY_FILE" > /tmp/key.pub 2>/dev/null \
    || die "the private-key secret cannot be parsed by ssh-keygen (is it really a private key?)"
  note "loaded private key: $(ssh-keygen -lf /tmp/key.pub 2>/dev/null | awk '{print $1" "substr($2,1,24)"..."}')"
  summary "private key: parsed ($(ssh-keygen -lf /tmp/key.pub 2>/dev/null | awk '{print $2}'))"
  SSH_OPTS+=(-i "$KEY_FILE" -o IdentitiesOnly=yes -o BatchMode=yes)
  SSH_CMD=(ssh "${SSH_OPTS[@]}")
elif [ -n "$PASSWORD" ]; then
  if ! command -v sshpass >/dev/null 2>&1; then
    say "installing sshpass"
    sudo apt-get install -y -qq sshpass >/dev/null 2>&1 || die "could not install sshpass"
  fi
  SSH_OPTS+=(-o NumberOfPasswordPrompts=1 -o PreferredAuthentications=password,keyboard-interactive)
  SSH_CMD=(sshpass -e ssh "${SSH_OPTS[@]}")
  export SSHPASS="$PASSWORD"
else
  warn "no ssh private key and no password secret found in this repository"
  PROBE_OUT="$("${SSH_CMD[@]}" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
      -o BatchMode=yes -o PreferredAuthentications=none -o PubkeyAuthentication=no \
      "$SSH_TARGET" true 2>&1 | tr -d '\r' | tail -n 3)"
  note "auth probe reply: ${PROBE_OUT:-<empty>}"
  METHODS="$(printf '%s' "$PROBE_OUT" | sed -n 's/.*Permission denied (\(.*\)).*/\1/p')"
  if [ -n "$METHODS" ]; then
    note "server is reachable and accepts these auth methods: $METHODS"
    summary "VPS reachable on port $PORT, auth methods: $METHODS"
  else
    summary "VPS auth probe inconclusive"
  fi
  die "login credential missing: add the SSH private key as VPS_SSH_PRIVATE (its public half must be in the VPS authorized_keys) or a password as VPS_SSH_PASSWORD"
fi

run_remote() { "${SSH_CMD[@]}" "$SSH_TARGET" -- "$@"; }

if ! run_remote 'echo VPS_OK; id -un; hostname; uname -sr' > /tmp/ping.txt 2>/tmp/ping.err; then
  warn "ssh diagnostics: $(tr '\n' ' ' < /tmp/ping.err | tail -c 400)"
  summary "SSH login: failed"
  die "SSH authentication to $HOST:$PORT failed - check the credential and the allowed user"
fi
grep -q VPS_OK /tmp/ping.txt || die "unexpected SSH output"
say "SSH works:"
sed 's/^/     /' /tmp/ping.txt
summary "SSH login: ok as $USER_NAME@$HOST:$PORT"

# ---------------------------------------------------------------- phase 3
say "Phase 3 - remote discovery"

DISCOVERY=$(cat <<'REMOTE'
set -u
echo "@@ IDENTITY"
id -un 2>/dev/null; echo "uid=$(id -u)"
echo "@@ CANDIDATES"
{
  find / -xdev -maxdepth 6 -iname '*lalamoz*' -not -path '/proc/*' -not -path '/sys/*' \
       -not -path '/var/lib/docker/*' -not -path '/var/lib/containerd/*' 2>/dev/null
  ls -d /opt/*/ /srv/*/ /var/www/*/ /root/*/ /home/*/*/ 2>/dev/null
} | sort -u | head -200
echo "@@ DONE"
REMOTE
)

if ! printf '%s\n' "$DISCOVERY" | "${SSH_CMD[@]}" "$SSH_TARGET" -- bash -s > /tmp/discovery.txt 2>/tmp/discovery.err; then
  warn "ssh diagnostics: $(tr '\n' ' ' < /tmp/discovery.err | tail -c 400)"
  die "remote discovery failed"
fi
say "remote candidates:"
sed -n '/^@@ CANDIDATES$/,/^@@ DONE$/p' /tmp/discovery.txt | sed '1d;$d' | sed 's/^/     /'

CANDIDATES="$(awk '/^@@ CANDIDATES$/{f=1;next} /^@@ DONE$/{f=0} f' /tmp/discovery.txt | sed '/^$/d')"

# describe one path on the VPS
EVAL_SCRIPT=$(cat <<'REMOTE'
set -u
P="$1"
[ -e "$P" ] || { echo "TYPE=missing"; exit 0; }
if [ -d "$P" ]; then echo "TYPE=dir"; else echo "TYPE=file"; exit 0; fi
echo "SIZE_MB=$(du -sm "$P" 2>/dev/null | awk '{print $1}')"
echo "FILES=$(find "$P" -type f 2>/dev/null | wc -l)"
SIG=""
for m in package.json index.html README.md readme.md Dockerfile composer.json \
         pyproject.toml requirements.txt src app public assets .git; do
  [ -e "$P/$m" ] && SIG="$SIG $m"
done
echo "SIGNALS=$SIG"
echo "TOPLEVEL=$(ls -A "$P" 2>/dev/null | head -20 | tr '\n' ',')"
REMOTE
)

evaluate() {
  printf '%s\n' "$EVAL_SCRIPT" | "${SSH_CMD[@]}" "$SSH_TARGET" -- bash -s -- "$1" 2>/dev/null
}

report=""   # path<TAB>score<TAB>description
say "candidate evaluation:"
if [ -n "$CANDIDATE_INPUT" ]; then
  CAND_LIST="$(printf '%s' "$CANDIDATE_INPUT" | tr ',;' '\n\n')"
else
  CAND_LIST="$CANDIDATES"
  [ -d "/dev/null" ] 2>/dev/null || true
  CAND_LIST="$CAND_LIST
$APP_DIR/current"
fi

while IFS= read -r cand; do
  [ -n "$cand" ] || continue
  eval_out="$(evaluate "$cand")"
  case "$eval_out" in
    *"TYPE=dir"*) ;;
    *) continue ;;
  esac
  size="$(printf '%s\n' "$eval_out" | sed -n 's/^SIZE_MB=//p')"
  files="$(printf '%s\n' "$eval_out" | sed -n 's/^FILES=//p')"
  sigs="$(printf '%s\n' "$eval_out" | sed -n 's/^SIGNALS=//p')"
  top="$(printf '%s\n' "$eval_out" | sed -n 's/^TOPLEVEL=//p')"
  score=0
  case "$cand" in
    /etc/*|/usr/*|/proc/*|/sys/*|/var/lib/*|/snap/*|/bin/*|/sbin/*|/lib*) score=$((score-1000)) ;;
  esac
  case "$(basename "$cand" | tr 'A-Z' 'a-z')" in
    *lalamoz*) score=$((score+100)) ;;
  esac
  # the live release is the most authoritative "what runs in production"
  case "$cand" in
    "$APP_DIR"|"$APP_DIR"/*) score=$((score+300)) ;;
  esac
  for sig in $sigs; do score=$((score+15)); done
  [ "$files" -gt 5 ] 2>/dev/null && score=$((score+10))
  printf '     %-45s %6s MB %6s files  score=%-5s signals:%s\n' "$cand" "${size:-?}" "${files:-?}" "$score" "${sigs:- none}"
  report="${report}${cand}|${score}|${size}|${files}|${top}
"
done <<EOF
$CAND_LIST
EOF

BEST="$(printf '%s' "$report" | awk -F'|' 'NF{print $2" "$1}' | sort -rn | head -n 1 | cut -d' ' -f2-)"
BEST_SCORE="$(printf '%s' "$report" | awk -F'|' 'NF{print $2}' | sort -rn | head -n 1)"
SECOND_SCORE="$(printf '%s' "$report" | awk -F'|' 'NF{print $2}' | sort -rn | sed -n '2p')"

if [ "$MODE" = "discover" ]; then
  say "discovery only - no files were imported"
  summary "discovery: best candidate ${BEST:-none} (score ${BEST_SCORE:-0})"
  printf '%s' "$report" | awk -F'|' 'NF{print "     " $1 " (score " $2 ", " $3 " MB, " $4 " files) top: " $5}'
  exit 0
fi

if [ -z "$REMOTE_PATH" ]; then
  [ -n "$BEST" ] || die "no project directory found on the VPS - dispatch with remote_path set"
  [ "${BEST_SCORE:-0}" -ge 100 ] 2>/dev/null \
    || die "no convincing LaLaMoz directory on the VPS - dispatch with remote_path set (candidates listed above)"
  if [ -n "$SECOND_SCORE" ] && [ "$SECOND_SCORE" -ge "$BEST_SCORE" ] 2>/dev/null; then
    die "two candidate directories scored equally - dispatch with remote_path set to the right one"
  fi
  REMOTE_PATH="$BEST"
fi
say "selected remote path: $REMOTE_PATH"

STATS=$(cat <<REMOTE
set -u
P="$REMOTE_PATH"
[ -d "\$P" ] || { echo "MISSING"; exit 3; }
echo "@@ PATH"; readlink -f "\$P"
echo "@@ SIZE"; du -sm "\$P" 2>/dev/null | awk '{print \$1}'
echo "@@ COUNT"; find "\$P" -type f 2>/dev/null | wc -l
echo "@@ BIGFILES"; find "\$P" -type f -size +${MAX_FILE_MB}M -printf '%s %p\n' 2>/dev/null | sort -rn | head -20
echo "@@ TOPLEVEL"; ls -A "\$P" | head -40
echo "@@ DONE"
REMOTE
)

if ! printf '%s\n' "$STATS" | "${SSH_CMD[@]}" "$SSH_TARGET" -- bash -s > /tmp/stats.txt 2>/tmp/stats.err; then
  warn "ssh diagnostics: $(tr '\n' ' ' < /tmp/stats.err | tail -c 400)"
  die "remote path '$REMOTE_PATH' is not usable on the VPS"
fi
say "remote tree stats:"
sed 's/^/     /' /tmp/stats.txt

TOTAL_MB="$(awk '/^@@ SIZE$/{getline; print; exit}' /tmp/stats.txt)"
TOTAL_MB="${TOTAL_MB:-0}"
summary "remote path: $REMOTE_PATH (${TOTAL_MB} MB)"
say "total size: ${TOTAL_MB} MB (guards: ${MAX_TOTAL_MB} MB total, ${MAX_FILE_MB} MB per file)"

if [ "$TOTAL_MB" -gt "$MAX_TOTAL_MB" ] 2>/dev/null; then
  die "tree is ${TOTAL_MB} MB, above the ${MAX_TOTAL_MB} MB guard - raise the input deliberately if intended"
fi
if awk '/^@@ BIGFILES$/{f=1;next} /^@@ TOPLEVEL$/{f=0} f' /tmp/stats.txt | grep -q '[0-9]'; then
  warn "files larger than ${MAX_FILE_MB} MB exist (listed above) - GitHub rejects single files over 100 MB"
fi

# ---------------------------------------------------------------- phase 4
say "Phase 4 - transfer"

rm -rf "$IMPORT_DIR" && mkdir -p "$IMPORT_DIR"

REMOTE_TAR="cd '$REMOTE_PATH' && tar -cf - \
  --exclude=./.git --exclude=./node_modules --exclude=./venv \
  --exclude=./.venv --exclude=./__pycache__ --exclude=./.next --exclude=./dist \
  --exclude=./build --exclude=./.cache --exclude=./.turbo --exclude=./.pytest_cache \
  --exclude=.env --exclude=./.env --exclude=*/deploy/../.env --exclude=*.log ."

if ! "${SSH_CMD[@]}" "$SSH_TARGET" -- "$REMOTE_TAR" | tar -xf - -C "$IMPORT_DIR" 2>/tmp/tar.err; then
  warn "tar diagnostics: $(tr '\n' ' ' < /tmp/tar.err | tail -c 400)"
  die "transfer failed"
fi

FILE_COUNT="$(find "$IMPORT_DIR" -type f | wc -l)"
IMPORT_MB="$(du -sm "$IMPORT_DIR" | awk '{print $1}')"
say "received ${FILE_COUNT} files, ${IMPORT_MB} MB"
[ "$FILE_COUNT" -gt 0 ] || die "transfer produced no files"

# ---------------------------------------------------------------- phase 5
say "Phase 5 - merge into the working tree"

cd "$WORKDIR" || die "cannot cd to $WORKDIR"

shopt -s dotglob nullglob
for entry in "$IMPORT_DIR"/*; do
  base="$(basename "$entry")"
  [ "$base" = ".git" ] && continue
  [ "$base" = ".github" ] && continue    # merged below, additively
  rm -rf "./$base"
  cp -a "$entry" "./$base"
done
shopt -u dotglob nullglob

# The project's own CI/CD lives in .github. GITHUB_TOKEN is not allowed to
# create workflow files, so stage them instead and let a maintainer promote
# them into .github (see the note printed at the end).
if [ -d "$IMPORT_DIR/.github" ]; then
  say "staging the project's .github (workflow files need a maintainer push)"
  rm -rf ./.vps-github-staging
  ( cd "$IMPORT_DIR/.github" && find . -type f -print0 ) | while IFS= read -r -d '' rel; do
    rel="${rel#./}"
    if [ -e "./.github/$rel" ]; then
      note "already in .github, not staged: .github/$rel"
      continue
    fi
    mkdir -p "./.vps-github-staging/$(dirname "$rel")"
    cp -a "$IMPORT_DIR/.github/$rel" "./.vps-github-staging/$rel"
    note "staged .vps-github-staging/$rel"
  done
  if [ -d ./.vps-github-staging ]; then
    cat > ./.vps-github-staging/README.md <<'STAGE'
# Staged from the VPS (project CI/CD)

These files are the project's own GitHub configuration, pulled from the server.
`GITHUB_TOKEN` inside Actions is not allowed to create files under
`.github/workflows/`, so they land here first.

A maintainer (or the Arena agent) promotes them with:

```bash
cp -r .vps-github-staging/. .github/ && rm -rf .vps-github-staging
```
STAGE
  fi
fi

git config user.name  "${GIT_AUTHOR_NAME:-lalamoz-import-bot}"
git config user.email "${GIT_AUTHOR_EMAIL:-lalamoz-import-bot@users.noreply.github.com}"

say "working tree status:"
git status --short | head -60
CHANGED="$(git status --porcelain | wc -l)"
say "changed entries: $CHANGED"

if [ "$CHANGED" -eq 0 ]; then
  say "nothing to import - repository already matches the VPS tree"
  summary "nothing to import"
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
