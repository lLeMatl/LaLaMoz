#!/usr/bin/env python3
"""Create a conservative, publishable copy of a deployment log.

The raw log can contain environment assignments, request URLs, cookies, or
private keys even when the updater intended to print only status information.
This helper is intentionally conservative: sensitive/unknown assignment lines
are replaced rather than trying to guess whether a value is secret.

Usage: python3 deploy/ci/sanitize_log.py INPUT OUTPUT
"""
from __future__ import annotations

import os
import re
import sys
import tempfile
from pathlib import Path

# Only these assignments are considered safe to retain.  Everything else is
# redacted, including database URLs and future secret variable names.
_SAFE_ASSIGNMENTS = {
    "app_dir", "release", "host", "user", "now", "previous",
    "postgres", "postgres_version", "schema_owner", "db_tables", "venv",
    "disk", "free_ram_mb", "service", "nginx", "session_days", "writer",
    "ai_file", "qwen_unit", "qwen_files", "brain_available", "keys",
    "SESSION_COOKIE_AGE", "CSRF_COOKIE_AGE", "AI_PROXY_ENABLED",
    "AI_PARALLEL_KEYS", "AI_HEDGE_AFTER_MS", "AI_KEY_MAX_CONCURRENT",
    "AI_KEY_ROTATE_SECONDS", "AI_KEY_COOLDOWN", "AI_KEY_COOLDOWN_MAX",
    "AI_MAX_ATTEMPTS", "AI_CHAT_MAX_ATTEMPTS", "AI_PROXY_TIMEOUT",
    "AI_CHAT_TIMEOUT", "ARMAN_ENABLED", "ARMAN_AUTO_LEVEL", "ALLOW_SIGNUP",
    "DEBUG", "rc", "status", "code", "listen443_lines", "health_check",
}
_ASSIGNMENT = re.compile(
    r"(?<![A-Za-z0-9_])(?P<key>[A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?P<value>[^\s;]+)"
)
_SENSITIVE_LABEL = re.compile(
    r"(?i)\b(?:secret|token|password|passwd|pwd|pass|api[_ -]?key|private[_ -]?key|"
    r"authorization|cookie|sessionid|csrftoken|signature)\b\s*[:=]"
)
_SENSITIVE_VALUE = re.compile(
    r"(?i)(?:\bBearer\s+\S+|\bsha256=[0-9a-f]{16,}|"
    r"(?:sessionid|csrftoken|token|key|secret|password|pwd|pass)=[^\s&;]+|"
    r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----)"
)
# A URL userinfo component can contain credentials even when the surrounding
# diagnostic field is allowlisted (for example, host=https://user:pass@host).
_URL_USERINFO = re.compile(r"(?i)://[^\s/]*@")
_SENSITIVE_WORD = re.compile(
    r"(?i)(?:api[_ -]?key|private[_ -]?key|password|passwd|secret|token|"
    r"cookie|authorization|sessionid|csrftoken)"
)
_PRIVATE_KEY_BEGIN = re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----")
_PRIVATE_KEY_END = re.compile(r"-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----")
_PRIVATE_KEY_BLOCK = re.compile(
    _PRIVATE_KEY_BEGIN.pattern + r".*?" + _PRIVATE_KEY_END.pattern,
    re.DOTALL,
)
_LONG_TOKEN = re.compile(r"(?<![A-Za-z0-9])[A-Za-z0-9_-]{48,}(?![A-Za-z0-9])")


def _safe_assignment(key: str, value: str) -> bool:
    if key not in _SAFE_ASSIGNMENTS:
        return False
    # Paths, hostnames, dates, numbers and booleans are useful diagnostics.
    # Do not retain a value that looks like a credential merely because its
    # variable name was added to the allowlist.  In particular, do not retain a
    # bare long token: a safe numeric/boolean key must not become a secret-copy
    # channel through an allowlisted value.
    if len(value) >= 48 and re.fullmatch(r"[A-Za-z0-9_-]+", value):
        return False
    return bool(re.fullmatch(r"[A-Za-z0-9_+./:@%,()\[\]-]{1,300}", value))


def sanitize_text(text: str) -> str:
    """Return text with credentials and unknown assignment values removed."""
    text = _PRIVATE_KEY_BLOCK.sub("[REDACTED PRIVATE KEY]", text)
    # A truncated key block must not leak its following lines as ordinary
    # diagnostics.  Keep only the safe prefix and fail closed from the marker.
    incomplete_key = _PRIVATE_KEY_BEGIN.search(text)
    if incomplete_key:
        text = text[:incomplete_key.start()] + "[REDACTED PRIVATE KEY]\n"
    output: list[str] = []
    for original in text.splitlines():
        line = original
        # Health/provider JSON is not a safe diagnostics format: it can contain
        # base URLs, onboarding identifiers, and future fields we do not know.
        if line.lstrip().startswith(("{", "[")):
            output.append("[REDACTED JSON log line]")
            continue
        assignments = list(_ASSIGNMENT.finditer(line))
        safe_assignments = bool(assignments) and all(
            _safe_assignment(match.group("key"), match.group("value"))
            for match in assignments
        )
        if _URL_USERINFO.search(line) or not safe_assignments and (
            _SENSITIVE_LABEL.search(line) or _SENSITIVE_VALUE.search(line)
            or _SENSITIVE_WORD.search(line)
        ):
            output.append("[REDACTED sensitive log line]")
            continue
        if _LONG_TOKEN.search(line):
            output.append("[REDACTED long token in log line]")
            continue

        # Redact the whole line for an unknown assignment.  This avoids leaving
        # the tail of a quoted/spaced secret after replacing only its first word.
        unsafe = False
        for match in _ASSIGNMENT.finditer(line):
            if not _safe_assignment(match.group("key"), match.group("value")):
                unsafe = True
                break
        if unsafe:
            output.append("[REDACTED unsafe assignment in log line]")
        else:
            output.append(line)
    return "\n".join(output) + ("\n" if text.endswith("\n") else "")


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: sanitize_log.py INPUT OUTPUT", file=sys.stderr)
        return 2
    source, destination = map(Path, sys.argv[1:])
    try:
        text = source.read_text(encoding="utf-8", errors="replace")
    except OSError:
        text = "(no local log)\n"
    # Write a private temporary file and atomically replace the destination.
    # This avoids following a pre-existing symlink in a shared temporary folder
    # and avoids a world-readable window between create and chmod.
    cleaned = sanitize_text(text)
    fd, temporary = tempfile.mkstemp(prefix=".sanitized-", dir=str(destination.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(cleaned)
        os.chmod(temporary, 0o600)
        os.replace(temporary, destination)
    except Exception:
        try:
            os.unlink(temporary)
        except OSError:
            pass
        raise
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
