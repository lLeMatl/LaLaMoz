#!/usr/bin/env python3
"""ایجنت‌های محلی LaLaMoz — CLI چند-نقشی (OpenAI-compatible؛ پیش‌فرض CrowLLM).

  run.py roles                      فهرست نقش‌ها
  run.py doctor                     بررسی شبکه + کلید (بدون چاپ کلید)
  run.py run --role R --task "..."  اجرای یک نقش

  git diff | run.py run --role reviewer --stdin
  run.py run --role planner --task "..." --include AGENTS.md

خروجی: متن پاسخ مدل (یا --json برای زنجیره‌کردن). --mock = تستِ آفلاین لولهٔ
انتقال؛ --dry-run = نمایش درخواست با Authorization ماسک‌شده.

Exit: 0 موفق · 2 مصرف نادرست · 3 کلید نیست · 4 شبکه · 5 خطا/پاسخ upstream
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import client as client_mod
    import roles as roles_mod
else:
    from . import client as client_mod
    from . import roles as roles_mod

MAX_INCLUDE_CHARS = 200_000  # سقف هر فایل --include (کاراکتر) — aop-entry.html ~153k

for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001 — استریم قابل‌پیکربندی نبود
        pass


# ---------------------------------------------------------------------------
# دستورها
# ---------------------------------------------------------------------------
def cmd_roles() -> int:
    print("نقش‌های موجود:")
    for name in roles_mod.role_names():
        role = roles_mod.ROLES[name]
        print(f"  - {name:9s} {role['label']} — {role['desc']}")
    return 0


def cmd_doctor(args) -> int:
    client_mod.load_env_files()
    base = client_mod.resolve_base(getattr(args, "base_url", None))
    model = client_mod.resolve_model(getattr(args, "model", None))
    key, source = client_mod.resolve_key()

    print("== LaLaMoz dev-agents doctor ==")
    print(f"base:   {base}")
    print(f"model:  {model}")
    print(f"key:    {'present (' + source + ')' if key else 'MISSING'}")
    loaded = client_mod.load_env_files()
    print("env:    " + (", ".join(str(p) for p in loaded) if loaded else "(no .env found)"))

    client = client_mod.ChatClient(base_url=base, api_key=key, model=model)
    network_ok = False
    detail = ""
    try:
        models = client.list_models()
        network_ok = True
        detail = f"reachable, {len(models)} model(s)" + (
            ": " + ", ".join(models[:8]) if models else ""
        )
    except client_mod.AgentError as exc:
        if exc.exit_code == 4:
            detail = f"BLOCKED/unreachable — {exc}"
        else:
            # پاسخ HTTP رسیده ⇒ شبکه سالم است؛ مشکل auth/endpoint است.
            network_ok = True
            detail = f"reachable, but endpoint error — {exc}"
    print(f"network: {'OK' if network_ok else 'NO'} — {detail}")

    ready = network_ok and bool(key)
    print(f"verdict: {'READY' if ready else 'NOT READY'}")
    if not ready:
        if not key:
            print(
                "  → Secret واحد AI_ENV_FILE را در GitHub Actions بگذارید؛ برای اجرای محلی "
                "می‌توانید AGENT_API_KEY یا CROWLLM_API_KEY را در env / .env (gitignored) "
                "قرار دهید — مقدارش را هرگز چاپ نکنید."
            )
        if not network_ok:
            print(
                "  → شبکه به gateway باز نیست (سندباکس فقط میزبان‌های مجاز github/npm/"
                "pypi را رها می‌کند). اجرای واقعی بیرون از این محیط ممکن است."
            )
    return 0 if ready else 1


def resolve_task(args) -> str:
    if getattr(args, "stdin", False):
        data = sys.stdin.read()
        if data.strip():
            return data
        raise client_mod.AgentError("stdin خالی است.", 2)
    if getattr(args, "task", None):
        return args.task
    if getattr(args, "file", None):
        path = Path(args.file)
        if not path.is_file():
            raise client_mod.AgentError(f"فایل ورودی پیدا نشد: {args.file}", 2)
        return path.read_text(encoding="utf-8", errors="replace")
    if not sys.stdin.isatty():
        data = sys.stdin.read()
        if data.strip():
            return data
    raise client_mod.AgentError(
        "ورودی ندارد: از --task «متن»، --file «فایل» یا pipe به stdin استفاده کن.",
        2,
    )


def read_includes(paths: list[str]) -> str:
    """خواندن فایل‌های زمینه — فقط داخل محدودهٔ پروژه (ریشهٔ ریپو یا cwd).

    محدودیت مسیر، یافته‌های P1/P2 نقش security است: include نباید بتواند فایلی
    خارج از مخزن را به سرویس بیرونی بفرستد — cwd فقط وقتی مجاز است که خودش
    داخل مخزن باشد (اجرای CLI از `/` یا دایرکتوری بیگانه همه‌چیز را باز نمی‌کند).
    """
    root = client_mod.repo_root().resolve()
    cwd = Path.cwd().resolve()
    allowed_roots = [root]
    if cwd.is_relative_to(root):
        allowed_roots.append(cwd)
    chunks: list[str] = []
    for raw in paths:
        path = Path(raw)
        if not path.is_absolute():
            path = cwd / path
        resolved = path.resolve()
        if not any(resolved.is_relative_to(a) for a in allowed_roots):
            raise client_mod.AgentError(
                f"فایل include خارج از محدودهٔ پروژه است: {raw}", 2
            )
        # فایل‌های حساسِ بالقوه داخل مخزن هم قابل include نیستند (یافتهٔ P1
        # نقش security): کلید/credential نباید هرگز به upstream فرستاده شود.
        name_lower = resolved.name.lower()
        sensitive = (
            name_lower == ".env"
            or (name_lower.startswith(".env.") and name_lower != ".env.example")
            or name_lower.endswith((".pem", ".key", ".p12", ".pfx", ".ppk", ".keystore"))
            or name_lower.startswith(("id_rsa", "id_ed25519", "id_ecdsa"))
        )
        if resolved.is_relative_to(root):
            sensitive = sensitive or ".git" in resolved.relative_to(root).parts
        if sensitive:
            raise client_mod.AgentError(
                f"فایل include حساس تشخیص داده شد و فرستاده نمی‌شود: {raw}", 2
            )
        if not resolved.is_file():
            raise client_mod.AgentError(f"فایل include پیدا نشد: {raw}", 2)
        text = resolved.read_text(encoding="utf-8", errors="replace")
        if len(text) > MAX_INCLUDE_CHARS:
            text = text[:MAX_INCLUDE_CHARS] + "\n…[بُریده شد: بیش از حد مجاز]"
        chunks.append(f"--- منبع: {raw} ---\n{text}")
    return "\n\n".join(chunks)


def cmd_run(args) -> int:
    role = roles_mod.ROLES.get(args.role)
    if role is None:
        raise client_mod.AgentError(f"نقش ناشناخته: {args.role}", 2)

    task = resolve_task(args)
    includes = read_includes(args.include)
    user_text = task if not includes else task + "\n\n" + includes
    base = client_mod.resolve_base(args.base_url)
    model = client_mod.resolve_model(args.model)

    if args.dry_run:
        preview = {
            "url": base + "/chat/completions",
            "headers": {
                "Authorization": "Bearer ***",
                "Content-Type": "application/json",
            },
            "payload": {
                "model": model,
                "messages": [
                    {"role": "system", "content": role["system"]},
                    {"role": "user", "content": user_text},
                ],
                "temperature": 0.3,
                "max_tokens": args.max_tokens,
                "stream": False,
            },
        }
        print(json.dumps(preview, ensure_ascii=False, indent=2))
        return 0

    if args.mock:
        answer = (
            f"[MOCK] نقش={args.role} مدل={model} "
            f"طول ورودی={len(user_text)} کاراکتر — این پاسخ واقعی نیست و فقط "
            "لولهٔ انتقال را تست می‌کند. برای مدل واقعی، `--mock` را بردارید."
        )
        if args.json:
            print(json.dumps(
                {"role": args.role, "model": model, "base": base,
                 "mock": True, "answer": answer},
                ensure_ascii=False, indent=2,
            ))
        else:
            print(answer)
        return 0

    client = client_mod.ChatClient(
        base_url=args.base_url, model=args.model, timeout=args.timeout
    )
    answer = client.chat(
        role["system"], user_text, temperature=0.3, max_tokens=args.max_tokens
    )
    # مسیر موفق هم ماسک می‌شود (یافتهٔ P1 نقش security): اگر upstream
    # در متن پاسخ، کلید را منعکس کرده باشد، هرگز به stdout/issue نرسد.
    answer = client.mask(answer)
    if args.json:
        print(json.dumps(
            {"role": args.role, "model": client.model, "base": client.base_url,
             "mock": False, "answer": answer},
            ensure_ascii=False, indent=2,
        ))
    else:
        print(answer)
    return 0


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------
def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="scripts/agents/run.py",
        description="ایجنت‌های محلی LaLaMoz (planner/builder/reviewer/qa/docs)",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("roles", help="فهرست نقش‌ها")

    doc = sub.add_parser("doctor", help="بررسی آمادگی (شبکه/کلید) بدون چاپ کلید")
    doc.add_argument("--base-url", default=None)
    doc.add_argument("--model", default=None)

    run = sub.add_parser("run", help="اجرای یک نقش")
    run.add_argument("--role", required=True, choices=roles_mod.role_names())
    run.add_argument("--task", default=None, help="متن وظیفه")
    run.add_argument("--file", default=None, help="خواندن وظیفه از فایل")
    run.add_argument("--stdin", action="store_true", help="خواندن وظیفه از stdin")
    run.add_argument("--include", action="append", default=[], metavar="FILE",
                     help="پیوستِ فایل زمینه (تکرارپذیر؛ مثلاً AGENTS.md یا diff)")
    run.add_argument("--model", default=None)
    run.add_argument("--base-url", default=None)
    run.add_argument("--max-tokens", type=int, default=4096)
    run.add_argument("--timeout", type=float, default=120.0)
    run.add_argument("--dry-run", action="store_true",
                     help="چاپ درخواست با Authorization ماسک‌شده؛ بدون فراخوانی")
    run.add_argument("--mock", action="store_true",
                     help="پاسخ آفلاینِ برچسب‌خورده؛ بدون شبکه")
    run.add_argument("--json", action="store_true", help="خروجی JSON ساختاریافته")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        if args.command == "roles":
            return cmd_roles()
        if args.command == "doctor":
            return cmd_doctor(args)
        if args.command == "run":
            return cmd_run(args)
        parser.error(f"دستور ناشناخته: {args.command}")
        return 2
    except client_mod.AgentError as exc:
        print(f"خطا: {exc}", file=sys.stderr)
        return exc.exit_code
    except BrokenPipeError:
        return 0
    except KeyboardInterrupt:
        print("لغو شد.", file=sys.stderr)
        return 130


if __name__ == "__main__":
    sys.exit(main())
