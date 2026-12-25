#!/usr/bin/env python3
"""Interactively replace the sole active Django admin staff password on the VPS.

Run as root with the project's Python, for example:
  sudo /opt/aop/venv/bin/python /opt/aop/current/deploy/set-admin-password.py
The password is entered without echo and stored only as Django's salted password hash.
"""
from __future__ import annotations

import getpass
import os
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "backend"))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.base")

import django  # noqa: E402

django.setup()
from django.contrib.auth import get_user_model  # noqa: E402


def main() -> int:
    if os.geteuid() != 0:
        print("Run as root to change the protected admin account.", file=sys.stderr)
        return 2

    staff = get_user_model()._default_manager.filter(is_active=True, is_staff=True)
    if staff.count() != 1:
        print("Expected exactly one active staff account; no password was changed.", file=sys.stderr)
        return 2

    while True:
        password = getpass.getpass("New admin password (at least 16 characters): ")
        confirmation = getpass.getpass("Repeat new password: ")
        if password != confirmation:
            print("Passwords did not match; try again.")
        elif len(password) < 16:
            print("Use at least 16 characters.")
        else:
            break

    user = staff.get()
    user.set_password(password)
    user.save(update_fields=["password"])
    print(f"Updated password for the sole active staff account ({user.get_username()}).")
    print("Restart aop-gunicorn to apply if required by your deployment setup.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
