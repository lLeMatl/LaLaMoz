#!/usr/bin/env python3
"""Execute a command with a dotenv file loaded without shell evaluation.

Usage: env_command.py ENV_FILE COMMAND [ARG ...]

The deployment scripts historically used ``source .env``.  That is unsafe for
values containing shell substitutions: sourcing evaluates them as code.  This
helper accepts the project's simple KEY=VALUE format, parses it as data, and
then execs the requested command with those values in its environment.
"""
from __future__ import annotations

import os
from pathlib import Path
import re
import sys

_KEY = re.compile(r"[A-Za-z_][A-Za-z0-9_]*\Z")
# Environment files are data, but some variables still cause code loading or
# command lookup in the executed process.  They must not be supplied by an
# uploaded AI env file or by a less-privileged deployment user.
_UNSAFE_KEYS = {
    "PATH", "PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP", "PYTHONINSPECT",
    "PYTHONBREAKPOINT", "PYTHONWARNINGS", "BASH_ENV", "ENV", "SHELLOPTS",
    "BASHOPTS", "PROMPT_COMMAND", "ZDOTDIR", "RUBYOPT", "RUBYLIB",
    "PERL5LIB", "PERL5OPT", "NODE_OPTIONS", "NODE_PATH",
    "PHP_INI_SCAN_DIR", "DJANGO_SETTINGS_MODULE",
}


def _is_unsafe_key(key: str) -> bool:
    return key in _UNSAFE_KEYS or key.startswith(("LD_", "GIT_"))


def _validate_key(key: str, value: str = "") -> None:
    if not _KEY.fullmatch(key) or "\x00" in value:
        raise ValueError("invalid environment assignment")
    if _is_unsafe_key(key):
        raise ValueError("unsafe environment key")


def load_env(path: Path) -> dict[str, str]:
    """Return literal assignments from *path*, or raise without echoing data."""
    values: dict[str, str] = {}
    with path.open("r", encoding="utf-8") as handle:
        for raw_line in handle:
            line = raw_line.rstrip("\r\n")
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            if stripped.startswith("export "):
                stripped = stripped[7:].lstrip()
            if "=" not in stripped:
                raise ValueError("invalid environment line")
            key, value = stripped.split("=", 1)
            key = key.strip()
            value = value.strip()
            _validate_key(key, value)
            # Accept the common quoted form without evaluating quotes or
            # substitutions.  Unquoted values remain literal, including `$()`.
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
                value = value[1:-1]
            values[key] = value
    return values


def _validate_stream(stream) -> None:
    """Validate assignments read from a stream without printing their values."""
    for raw_line in stream:
        line = raw_line.rstrip("\r\n")
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith("export "):
            stripped = stripped[7:].lstrip()
        if "=" not in stripped:
            raise ValueError("invalid environment line")
        key, value = stripped.split("=", 1)
        _validate_key(key.strip(), value.strip())


def _execution_environment(values: dict[str, str]) -> dict[str, str]:
    """Merge file data without allowing it to replace executable settings.

    The deployment scripts deliberately provide PATH, PYTHONPATH, and the
    production Django settings module in their trusted parent environment.
    Preserve those, but remove other loader variables inherited from callers.
    """
    preserved = {"PATH", "PYTHONPATH", "DJANGO_SETTINGS_MODULE"}
    environment = {
        key: value for key, value in os.environ.items()
        if not _is_unsafe_key(key) or key in preserved
    }
    environment.update(values)
    return environment


def main(argv: list[str]) -> int:
    try:
        if len(argv) == 2 and argv[1] == "--validate":
            _validate_stream(sys.stdin)
            return 0
        if len(argv) < 3:
            print("usage: env_command.py ENV_FILE COMMAND [ARG ...]", file=sys.stderr)
            return 2
        values = load_env(Path(argv[1]))
        environment = _execution_environment(values)
        os.execvpe(argv[2], argv[2:], environment)
    except (OSError, UnicodeError, ValueError):
        # Do not include the line, path, value, or exception text: any of those
        # can contain credentials from a malformed environment file.
        print("environment loading or command execution failed", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
