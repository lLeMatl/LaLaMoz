#!/usr/bin/env python3
"""Measure the real first-load transfer of both entry pages (no browser needed).

For every same-origin `<link rel=stylesheet|preload>`, `<script src>` and the
inline blocks, this prints raw and gzip -6 bytes — the same compression level
nginx uses. Optional media/assets are grouped separately so the number that
matters (what must arrive before the dashboard is usable) is never inflated.

Usage:
  python3 scripts/measure_load.py            # current tree
  python3 scripts/measure_load.py --json     # machine readable
  python3 scripts/measure_load.py --with-extra   # include lazy/on-demand files
"""
from __future__ import annotations

import gzip
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

PAGES = {
    "index.html": "dashboard shell",
    "aop-entry.html": "onboarding flow",
}

# Files that are deliberately NOT part of the first load any more (loaded on demand).
ON_DEMAND = {
    "assets/js/highlight.js": "first code block in an AI reply",
    "assets/js/katex.js": "first math formula in an AI reply",
    "assets/js/lottie.min.js": "first exercise animation",
    "assets/data/workout-lottie/index.js": "first exercise animation (index)",
    "assets/data/workout-lottie/shard-1.js": "first exercise animation (one shard)",
    "VID_20261202_192047_882.mp4": "two completed quests",
    "WATER.mp4": "first glass of water",
}

SRC_RE = re.compile(r'(?:src|href)\s*=\s*["\']([^"\']+)["\']')
INLINE_RE = re.compile(r"<script(?![^>]*\bsrc=)[^>]*>(.*?)</script\s*>", re.S | re.I)


def gz_bytes(data: bytes) -> int:
    return len(gzip.compress(data, 6))


def local(url: str) -> str | None:
    if url.startswith(("http://", "https://", "data:", "//", "#")):
        return None
    clean = url.split("?")[0].split("#")[0]
    if clean.startswith("./"):
        clean = clean[2:]
    return clean


def measure_page(page: str) -> dict:
    html = (ROOT / page).read_text(encoding="utf-8")
    files: dict[str, dict] = {}
    for m in re.finditer(r"<link\b[^>]*>", html):
        tag = m.group(0)
        rel = re.search(r'rel\s*=\s*["\']([^"\']+)', tag)
        if not rel or not re.search(r"stylesheet|preload|modulepreload", rel.group(1)):
            continue
        src = SRC_RE.search(tag)
        key = local(src.group(1)) if src else None
        if not key:
            continue
        files.setdefault(key, {"kind": "css" if key.endswith(".css") else "js"})
    for m in re.finditer(r"<script\b[^>]*\bsrc\s*=\s*[\"']([^\"']+)", html):
        key = local(m.group(1))
        if key:
            files.setdefault(key, {"kind": "js"})
    inline = []
    for body in INLINE_RE.findall(html):
        raw = body.encode("utf-8")
        inline.append({"raw": len(raw), "gz": gz_bytes(raw)})

    rows = []
    missing = []
    for key, info in files.items():
        path = ROOT / key
        if not path.exists():
            missing.append(key)
            continue
        data = path.read_bytes()
        rows.append({
            "path": key,
            "kind": info["kind"],
            "raw": len(data),
            "gz": gz_bytes(data),
            "on_demand": key in ON_DEMAND,
        })
    doc = (ROOT / page).read_bytes()
    rows.append({"path": page, "kind": "html", "raw": len(doc), "gz": gz_bytes(doc), "on_demand": False})
    rows.sort(key=lambda r: -r["gz"])
    critical = [r for r in rows if not r["on_demand"]]
    return {
        "page": page,
        "files": rows,
        "inline_bytes": sum(i["raw"] for i in inline),
        "inline_gz": sum(i["gz"] for i in inline),
        "critical_raw": sum(r["raw"] for r in critical) + sum(i["raw"] for i in inline),
        "critical_gz": sum(r["gz"] for r in critical) + sum(i["gz"] for i in inline),
        "on_demand_gz": sum(r["gz"] for r in rows if r["on_demand"]),
        "missing": missing,
    }


def human(n: int) -> str:
    return f"{n / 1024:.0f} KB"


def main() -> int:
    results = {p: measure_page(p) for p in PAGES}
    if "--json" in sys.argv:
        print(json.dumps(results, ensure_ascii=False, indent=2))
        return 0
    for page, data in results.items():
        print(f"\n=== {page} — {PAGES[page]} ===")
        print(f"{'file':44s} {'raw':>9s} {'gzip':>9s}")
        for row in data["files"][:12]:
            mark = " (on demand)" if row["on_demand"] else ""
            print(f"{row['path'][:44]:44s} {human(row['raw']):>9s} {human(row['gz']):>9s}{mark}")
        print(f"{'(inline scripts in the page)':44s} {human(data['inline_bytes']):>9s} {human(data['inline_gz']):>9s}")
        print(
            f"\nfirst load: {human(data['critical_raw'])} raw / "
            f"{human(data['critical_gz'])} gzip   ·   deferred: {human(data['on_demand_gz'])} gzip"
        )
        if data["missing"]:
            print("missing files:", ", ".join(data["missing"]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
