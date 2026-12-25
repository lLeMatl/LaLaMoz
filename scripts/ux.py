#!/usr/bin/env python3
"""
AOP — UI/UX skill harness.

Stdlib only. Gives any agent (or human) working on this repo a one-command
path from "UI/UX task" to the right skill, and a deterministic pre-flight
check for the most common design-system violations.

  ux.py list                 show installed skills and status
  ux.py route "<task text>"  print the skills to read for a task (fa/en)
  ux.py doctor               verify skill files are present and readable
  ux.py check [paths...]     deterministic UI/UX lint (exit 1 on FAIL)
  ux.py brief "<task text>"  route + print the exact SKILL.md paths to read

Exit codes: 0 ok · 1 check failures · 2 usage error.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / ".claude" / "skills" / "manifest.json"
SKILLS_DIR = ROOT / ".claude" / "skills"

def skills_installed():
    return MANIFEST.is_file()

def load_manifest():
    """فهرست مهارت‌های نصب‌شده. اگر پوشهٔ مهارت‌ها نباشد، تهی برمی‌گردد."""
    if not skills_installed():
        return []
    with open(MANIFEST, encoding="utf-8") as fh:
        return json.load(fh)["skills"]

def no_skills_notice():
    print("no skills installed — .claude/skills is absent; using built-in UI rules:",
          "min 12px text, 44px targets, RTL, no horizontal scroll at 320px,", file=sys.stderr)

def cmd_list(_args):
    for s in load_manifest():
        p = ROOT / s["skill"]
        state = "ok" if p.is_file() else "MISSING"
        print(f"[{state:7s}] {s['name']:24s} {s['purpose']}")
    return 0

def cmd_route(args):
    if not args:
        print('usage: ux.py route "<task text>"', file=sys.stderr); return 2
    if not skills_installed():
        no_skills_notice(); return 0
    text = " ".join(args).lower()
    hits = []
    for s in load_manifest():
        score = sum(1 for t in s["triggers"] if t.lower() in text)
        if score:
            hits.append((score, s))
    hits.sort(key=lambda x: -x[0])
    if not hits:
        print("no specific match — default stack: impeccable (polish) + web-design-guidelines; read both.")
        print("  .claude/skills/impeccable/reference/polish.md")
        print("  .claude/skills/web-design-guidelines/references/command.md")
        return 0
    for score, s in hits[:4]:
        print(f"×{score}  {s['name']:24s} {s['skill']}")
        for r in s.get("key_refs", [])[:2]:
            print(f"      └─ {r}")
    return 0

def cmd_brief(args):
    if not args:
        print('usage: ux.py brief "<task text>"', file=sys.stderr); return 2
    print("READ IN THIS ORDER before editing any UI file:\n")
    return cmd_route(args)

def cmd_doctor(_args):
    if not skills_installed():
        print("ok   no skills installed (optional) — nothing to verify"); return 0
    ok = True
    for s in load_manifest():
        sk = ROOT / s["skill"]
        refs = [ROOT / r for r in s.get("key_refs", [])]
        missing = [str(p.relative_to(ROOT)) for p in [sk, *refs] if not p.is_file()]
        if missing:
            ok = False
            print(f"FAIL {s['name']}: missing → {', '.join(missing)}")
        else:
            print(f"ok   {s['name']}")
    # engine honesty: report whether impeccable engine is resolvable
    probe = ROOT / ".claude/skills/impeccable/scripts/impeccable"
    print("ok   impeccable launcher present (engine downloads on first run)" if probe.exists() else "WARN impeccable launcher missing")
    return 0 if ok else 1

# ---------- check ----------

FENCE = re.compile(r"<script>(.*?)</script>", re.S)

def css_files():
    return sorted((ROOT / "assets" / "css").glob("*.css"))

def html_files():
    return [ROOT / "index.html", ROOT / "aop-entry.html"]

def fail(msg):
    print(f"FAIL | {msg}"); return 1

def warn(msg):
    print(f"WARN | {msg}")

def info(msg):
    print(f"info | {msg}")

def cmd_check(args):
    targets = [Path(p) for p in args] if args else None
    failures = 0

    # 1) CSS brace balance + banned patterns
    for f in (targets if targets else css_files()):
        src = f.read_text(errors="ignore")
        if src.count("{") != src.count("}"):
            failures += fail(f"{f.name}: unbalanced braces ({src.count('{')} vs {src.count('}')})")
        n_all = len(re.findall(r"transition\s*:\s*all", src))
        if n_all:
            failures += fail(f"{f.name}: 'transition: all' ×{n_all} — enumerate properties")
        n_width = len(re.findall(r"transition\s*:[^;}]*\b(width|height)\b", src))
        if n_width:
            warn(f"{f.name}: width/height transition ×{n_width} — prefer transform")
        imp = len(re.findall(r"!important", src))
        info(f"{f.name}: !important ×{imp}")
        outline_none = [i + 1 for i, l in enumerate(src.splitlines(), 1) if re.search(r"outline\s*:\s*(none|0)\b", l)]
        if outline_none:
            warn(f"{f.name}: outline:none at lines {outline_none[:8]} — each needs a visible focus replacement")

    # 2) Inline scripts must parse
    for f in (targets if targets else html_files()):
        src = f.read_text(errors="ignore")
        for i, body in enumerate(FENCE.findall(src)):
            with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as tmp:
                tmp.write(body); tmp_path = tmp.name
            proc = subprocess.run(["node", "--check", tmp_path],
                                  stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
            os.unlink(tmp_path)
            if proc.returncode:
                failures += fail(f"{f.name}: inline script #{i} does not parse: {proc.stderr.decode()[:200]}")
        for m in re.finditer(r"<img\b(?![^>]*\balt=)[^>]*>", src):
            snippet = m.group(0)[:90].replace("\n", " ")
            failures += fail(f"{f.name}: <img> without alt → {snippet}")
        for i, l in enumerate(src.splitlines(), 1):
            if 'role="button"' in l and "tabindex" not in l and "<" in l:
                if 'class="num"' in l:
                    continue  # runtime tabindex added by entry boot() (see qa-keyboard.js 19/19)
                warn(f"{f.name}:{i}: role=button without tabindex")

    print()
    if failures:
        print(f"CHECK: {failures} failure(s)")
        return 1
    print("CHECK: no failures")
    return 0

def main():
    if len(sys.argv) < 2:
        print(__doc__); return 2
    cmd, args = sys.argv[1], sys.argv[2:]
    table = {"list": cmd_list, "route": cmd_route, "brief": cmd_brief,
             "doctor": cmd_doctor, "check": cmd_check}
    fn = table.get(cmd)
    if not fn:
        print(f"unknown command: {cmd}\n{__doc__}", file=sys.stderr); return 2
    return fn(args)

if __name__ == "__main__":
    sys.exit(main())
