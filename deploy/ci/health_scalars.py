#!/usr/bin/env python3
"""Reduce a health JSON document to a fixed, non-sensitive scalar schema."""
from __future__ import annotations

import json
import sys


def parse(document) -> str:
    try:
        data = json.loads(document)
        if not isinstance(data, dict):
            raise ValueError("health response is not an object")
    except (TypeError, ValueError, json.JSONDecodeError):
        return "health_parse=failed"

    status = data.get("status") if data.get("status") in ("ok", "degraded") else "unknown"
    fields = [("health_status", status)]
    for key in ("db", "ai_proxy", "registration"):
        value = data.get(key)
        fields.append(("health_" + key, str(value).lower() if isinstance(value, bool) else "unknown"))
    days = data.get("session_days")
    fields.append((
        "health_session_days",
        str(days) if isinstance(days, int) and not isinstance(days, bool) and days >= 0 else "unknown",
    ))
    return " ".join(f"{key}={value}" for key, value in fields)


if __name__ == "__main__":
    print(parse(sys.stdin.read()))
