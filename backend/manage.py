#!/usr/bin/env python3
"""مدیریت جنگو — محیط با DJANGO_ENV انتخاب می‌شود: dev | prod | test."""
import os
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
# فایل .env کنار manage.py یا مسیر مشترک استقرار
try:
    import environ
    for candidate in (BASE_DIR / ".env", Path("/opt/aop/shared/.env")):
        if candidate.is_file():
            environ.Env.read_env(str(candidate))
            break
except ImportError:
    pass


def main():
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    from django.core.management import execute_from_command_line
    execute_from_command_line(sys.argv)


if __name__ == "__main__":
    main()
