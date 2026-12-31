#!/usr/bin/env bash
# Write a known_hosts file pinned to an explicitly configured SSH host key.
#
# Usage:
#   SSH_HOST_KEY='ssh-ed25519 AAAA...' bash deploy/ssh-host-key.sh HOST PORT OUTPUT
#   SSH_HOST_FINGERPRINTS='SHA256:...,SHA256:...' \
#     bash deploy/ssh-host-key.sh HOST PORT OUTPUT
#
# A fresh ssh-keyscan is only an observation tool.  It is never trusted on its
# own: with fingerprints, only lines whose fingerprint matches the pin are
# written; with a public key, that key is written directly.  Missing or
# mismatched pins fail closed.  No private key or secret value is printed.
set -euo pipefail

if [[ $# -ne 3 ]]; then
  echo "usage: ssh-host-key.sh HOST PORT OUTPUT" >&2
  exit 2
fi

HOST=$1
PORT=$2
OUTPUT=$3
PINNED_KEY=${SSH_HOST_KEY:-}
PINNED_FPS=${SSH_HOST_FINGERPRINTS:-}
# Accept the legacy secret aliases here as well as in the caller scripts.  Do
# not use shell || precedence: multiple configured fingerprints are all valid
# pins, and dropping all but the first can make a valid connection fail.
for name in VPS_HOST_FINGERPRINTS VPS_SSH_FINGERPRINT VPS_FINGERPRINT VPS_SSH_HOST_FINGERPRINT; do
  value=${!name:-}
  if [[ -n "$value" ]]; then
    PINNED_FPS+=$'\n'"$value"
  fi
done

[[ "$PORT" =~ ^[0-9]+$ ]] || { echo "invalid SSH port" >&2; exit 2; }
[[ -n "$HOST" && "$HOST" != *[[:space:]]* ]] || { echo "invalid SSH host" >&2; exit 2; }
[[ -n "$PINNED_KEY" || -n "$PINNED_FPS" ]] || {
  echo "SSH host verification requires SSH_HOST_KEY or SSH_HOST_FINGERPRINTS; refusing trust-on-first-use." >&2
  exit 1
}

if [[ "$PORT" == "22" ]]; then
  HOST_PATTERN=$HOST
else
  HOST_PATTERN="[$HOST]:$PORT"
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
KNOWN="$TMP/known_hosts"
: > "$KNOWN"

fail() {
  echo "SSH host pinning failed: $*" >&2
  exit 1
}

# Split comma/semicolon/whitespace-separated fingerprints without ever
# evaluating their contents as shell code.
mapfile -t EXPECTED_FPS < <(
  printf '%s' "$PINNED_FPS" | tr ',;' '\n\n' | tr -s '[:space:]' '\n' | sed '/^$/d'
)

fingerprint_matches() {
  local actual=$1 expected
  for expected in "${EXPECTED_FPS[@]}"; do
    [[ -n "$expected" && "$actual" == "$expected" ]] && return 0
  done
  return 1
}

if [[ -n "$PINNED_KEY" ]]; then
  # A known_hosts line is not accepted here: the secret must be a raw OpenSSH
  # public-key line, which makes accidental use of a deploy key fail visibly.
  [[ "$PINNED_KEY" != *$'\n'* ]] || fail "SSH_HOST_KEY must be one raw OpenSSH public-key line."
  [[ "$PINNED_KEY" == ssh-* || "$PINNED_KEY" == ecdsa-* || "$PINNED_KEY" == sk-* ]] \
    || fail "SSH_HOST_KEY must be one raw OpenSSH public-key line."
  printf '%s\n' "$PINNED_KEY" > "$TMP/pinned.pub"
  ssh-keygen -lf "$TMP/pinned.pub" >/dev/null 2>&1 \
    || fail "SSH_HOST_KEY is not a valid OpenSSH public key."
  if [[ -n "$PINNED_FPS" ]]; then
    PINNED_FP=$(ssh-keygen -lf "$TMP/pinned.pub" 2>/dev/null | awk '{print $2}')
    fingerprint_matches "$PINNED_FP" || fail "the configured public key does not match any configured fingerprint."
  fi
  printf '%s %s\n' "$HOST_PATTERN" "$PINNED_KEY" > "$KNOWN"
else
  SCAN="$TMP/keyscan"
  if ! ssh-keyscan -T 15 -p "$PORT" "$HOST" > "$SCAN" 2>/dev/null || [[ ! -s "$SCAN" ]]; then
    fail "could not retrieve a host key to compare with the configured fingerprint."
  fi
  MATCHED="$TMP/matched"
  : > "$MATCHED"
  while IFS= read -r line; do
    [[ -z "$line" || "$line" == \#* ]] && continue
    printf '%s\n' "$line" > "$TMP/candidate"
    FP=$(ssh-keygen -lf "$TMP/candidate" 2>/dev/null | awk '{print $2}') || continue
    if fingerprint_matches "$FP"; then
      printf '%s\n' "$line" >> "$MATCHED"
    fi
  done < "$SCAN"
  [[ -s "$MATCHED" ]] || fail "none of the scanned host keys match the configured fingerprint."
  # Do not copy the other scanned keys: accepting an unpinned key would undo
  # the purpose of the pin.
  cat "$MATCHED" > "$KNOWN"
fi

[[ -s "$KNOWN" ]] || fail "no verified host key was produced."
install -m 600 "$KNOWN" "$OUTPUT"
echo "SSH host key pinned; unverified keyscan results were not trusted."
