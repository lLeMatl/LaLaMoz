#!/usr/bin/env python3
"""Install/uninstall the loopback agent daemon as a persistent systemd user service."""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT / "multi-agent" / "scripts" / "cli.py"
CONFIG = Path(os.environ.get("MA_CONFIG_DIR") or (Path.home() / ".config" / "lalamoz-agent")).expanduser()
DATA = Path(os.environ.get("MA_DATA_DIR") or (Path.home() / ".local" / "share" / "lalamoz-agent")).expanduser()
UNIT = Path.home() / ".config" / "systemd" / "user" / "lalamoz-agent.service"
ENV_FILE = CONFIG / "agent.env"


def systemd_quote(path: Path) -> str:
    return str(path.resolve()).replace("\\", "\\\\").replace(" ", "\\x20").replace("\t", "\\x09")


def install() -> int:
    if not sys.platform.startswith("linux") or not shutil_which("systemctl"):
        print("این نصاب فقط برای Linux دارای systemd --user است؛ اجرای مستقیم با cli.py daemon هم ممکن است.", file=sys.stderr)
        return 2
    CONFIG.mkdir(parents=True, exist_ok=True, mode=0o700)
    DATA.mkdir(parents=True, exist_ok=True, mode=0o700)
    UNIT.parent.mkdir(parents=True, exist_ok=True)
    if not ENV_FILE.exists():
        ENV_FILE.write_text(
            "# Optional provider credentials. Keep this file private (chmod 600).\n"
            "# AI_API_KEY=\n# TAVILY_API_KEY=\n",
            encoding="utf-8",
        )
    try:
        ENV_FILE.chmod(0o600)
    except OSError:
        pass
    unit = f"""[Unit]
Description=LaLaMoz local multi-agent assistant
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory={systemd_quote(ROOT)}
EnvironmentFile=-{systemd_quote(ENV_FILE)}
Environment=MA_RUN_DIR={systemd_quote(DATA / 'runs')}
Environment=MA_DATA_DIR={systemd_quote(DATA)}
Environment=MA_CONFIG_DIR={systemd_quote(CONFIG)}
ExecStart={systemd_quote(Path(sys.executable))} {systemd_quote(CLI)} daemon --host 127.0.0.1 --port 8765 --run-dir {systemd_quote(DATA / 'runs')}
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ReadWritePaths={systemd_quote(ROOT)} {systemd_quote(DATA)} {systemd_quote(CONFIG)}

[Install]
WantedBy=default.target
"""
    UNIT.write_text(unit, encoding="utf-8")
    try:
        UNIT.chmod(0o600)
    except OSError:
        pass
    for command in (["systemctl", "--user", "daemon-reload"],
                    ["systemctl", "--user", "enable", "--now", "lalamoz-agent.service"]):
        result = subprocess.run(command, capture_output=True, text=True)
        if result.returncode:
            print("systemd failed; service file remains at:", UNIT)
            print((result.stderr or result.stdout).strip()[:1000])
            return result.returncode
    print("LaLaMoz agent service enabled; restart=always. Credentials can be configured in:", ENV_FILE)
    print("Local auth token is generated automatically and its value is hidden. Bind address: 127.0.0.1:8765")
    return 0


def uninstall() -> int:
    if not sys.platform.startswith("linux") or not shutil_which("systemctl"):
        print("systemd --user is not available", file=sys.stderr)
        return 2
    subprocess.run(["systemctl", "--user", "disable", "--now", "lalamoz-agent.service"], check=False)
    UNIT.unlink(missing_ok=True)
    subprocess.run(["systemctl", "--user", "daemon-reload"], check=False)
    print("Service unit removed; queue, credentials, token, and run history were left untouched:", DATA, CONFIG)
    return 0


def shutil_which(name: str) -> str | None:
    import shutil
    return shutil.which(name)


def main() -> int:
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--install", action="store_true")
    group.add_argument("--uninstall", action="store_true")
    args = parser.parse_args()
    return install() if args.install else uninstall()


if __name__ == "__main__":
    raise SystemExit(main())
