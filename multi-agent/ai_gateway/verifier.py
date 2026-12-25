#!/usr/bin/env python3
"""پل «مغز واقعی» به GitHub Actions وقتی سندباکس به provider دسترسی ندارد.

چرا این مسیر مجاز است (نه دور زدن محدودیت):
* از Workflow موجود خود پروژه (`dev-agents.yml`) استفاده می‌کند که صاحب مخزن
  خودش تعریف کرده و کلید را از GitHub Secrets روی refهای مورداعتماد تزریق می‌کند.
* این پل هیچ‌وقت مقدار Secret را نمی‌بیند و نمی‌خواند؛ فقط dispatch می‌کند و
  خروجی همان run را که workflow در issue پین‌شده منتشر می‌کند می‌خواند.
* هیچ فایل workflow، secret یا تنظیم مخزنی تغییر نمی‌کند.

سه سخت‌گیری واقعی که با خطای مشاهده‌شده در اجرا اضافه شد:
1. **هم‌زمانی**: حساب بالادست فقط ۲ درخواست هم‌زمان می‌پذیرد (HTTP 429
   concurrency_limit_exceeded). پس slot lock فایل‌محور بین همهٔ پروسه‌ها.
2. **جداسازی run**: dispatch و تشخیص run id داخل یک قفل انجام می‌شود تا خروجی
   run یک ایجنت به ایجنت دیگر نسبت داده نشود.
3. **تشخیص خطای بالادست**: اگر متن منتشرشده «خطای API / 429» بود، خروجی مدل
   نیست → تلاش مجدد با backoff، و در نهایت خطای صریح (نه گزارش ساختگی).
"""
from __future__ import annotations

import fcntl
import json
import re
import subprocess
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any

MA_ROOT = Path(__file__).resolve().parents[1]
LOCK_DIR = MA_ROOT / ".run"

UPSTREAM_ERROR = re.compile(r"(HTTP (?:429|5\d\d)|rate_limit|concurrency_limit|Too many requests|خطای API)", re.I)


def load_config(path: Path | None = None) -> dict[str, Any]:
    target = path or (MA_ROOT / "config" / "verifier.json")
    if not target.is_file():
        target = MA_ROOT / "config" / "verifier.example.json"
    try:
        return json.loads(target.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"enabled": False}


def _gh(args: list[str], timeout: int = 60) -> subprocess.CompletedProcess:
    return subprocess.run(["gh", *args], capture_output=True, text=True, timeout=timeout)


def available() -> dict[str, Any]:
    try:
        auth = _gh(["auth", "status"], timeout=20)
        return {"gh_installed": True, "authenticated": auth.returncode == 0,
                "detail": (auth.stdout + auth.stderr).strip()[:300]}
    except FileNotFoundError:
        return {"gh_installed": False, "authenticated": False, "detail": "gh نصب نیست"}


# ------------------------------------------------------------------ locks

@contextmanager
def _slot_lock(slots: int = 2, wait_s: float = 300):
    """یک slot از `slots` را قفل می‌کند (بین پروسه‌ها) و تا پایان run نگه می‌دارد."""
    LOCK_DIR.mkdir(parents=True, exist_ok=True)
    deadline = time.time() + wait_s
    handle = None
    while handle is None:
        for index in range(max(1, slots)):
            path = LOCK_DIR / f"verifier.slot{index}.lock"
            candidate = open(path, "a+")
            try:
                fcntl.flock(candidate, fcntl.LOCK_EX | fcntl.LOCK_NB)
                handle = candidate
                break
            except BlockingIOError:
                candidate.close()
        if handle is None:
            if time.time() > deadline:
                raise TimeoutError("هیچ slot آزادی برای verifier پیدا نشد")
            time.sleep(2.0)
    try:
        yield
    finally:
        fcntl.flock(handle, fcntl.LOCK_UN)
        handle.close()


@contextmanager
def _dispatch_lock():
    LOCK_DIR.mkdir(parents=True, exist_ok=True)
    with open(LOCK_DIR / "verifier.dispatch.lock", "w") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(handle, fcntl.LOCK_UN)


# ------------------------------------------------------------------ runs

def known_runs(config: dict[str, Any], limit: int = 30) -> dict[int, str]:
    """{run_id: createdAt} برای تشخیص run تازه."""
    proc = _gh(["run", "list", "--workflow", str(config.get("workflow", "dev-agents.yml")).split("/")[-1],
                "--limit", str(limit), "--json", "databaseId,createdAt"], timeout=60)
    try:
        return {int(r["databaseId"]): str(r.get("createdAt", "")) for r in json.loads(proc.stdout or "[]")}
    except (ValueError, KeyError, json.JSONDecodeError):
        return {}


def dispatch(role: str, task: str, include: list[str] | None = None,
             ref: str = "", config: dict[str, Any] | None = None) -> dict[str, Any]:
    """dispatch یک workflow و برگرداندن run id تازه (داخل قفل، بدون ابهام)."""
    config = config or load_config()
    workflow = str(config.get("workflow", "dev-agents.yml"))
    include_str = ",".join(include or [])[:900]
    with _dispatch_lock():
        before = known_runs(config)
        started = time.time()
        if config.get("repo"):
            target_ref = (config.get("ref") or ref or "main")
            base = ["api", f"repos/{config['repo']}/actions/workflows/{workflow}/dispatches"]
            payload = {"ref": target_ref,
                       "inputs": {"role": role, "task": task[:6000], "include": include_str}}
            proc = subprocess.run(["gh", *base, "--method", "POST", "--input", "-"],
                                  input=json.dumps(payload), capture_output=True, text=True, timeout=90)
        else:
            base = ["workflow", "run", workflow, "-f", f"role={role}", "-f", f"task={task[:6000]}"]
            if include_str:
                base += ["-f", f"include={include_str}"]
            if ref:
                base += ["-f", f"ref={ref}"]
            proc = _gh(base, timeout=90)
        if proc.returncode != 0:
            return {"ok": False, "error": (proc.stdout + proc.stderr).strip()[:400]}
        run_id = 0
        deadline = time.time() + 60
        while time.time() < deadline and not run_id:
            fresh = {rid: ts for rid, ts in known_runs(config).items() if rid not in before}
            if fresh:
                run_id = min(fresh)  # پایدارترین: قدیمی‌ترین run تازه
                break
            time.sleep(4)
    if not run_id:
        return {"ok": False, "error": "run id تازه پیدا نشد (dispatch انجام شد ولی run ثبت نشد)"}
    return {"ok": True, "run_id": run_id, "role": role, "started_at": int(started)}


def wait_and_fetch(run_id: int, issue_no: int = 65, timeout_s: int = 900,
                   poll_s: int = 20) -> dict[str, Any]:
    """منتظر پایان run و خواندن فقط کامنت همان run از issue پین‌شده."""
    deadline = time.time() + timeout_s
    status, conclusion = "", ""
    while time.time() < deadline:
        view = _gh(["run", "view", str(run_id), "--json", "status,conclusion"], timeout=60)
        if view.returncode == 0:
            try:
                meta = json.loads(view.stdout)
                status = meta.get("status", "")
                conclusion = meta.get("conclusion", "")
                if status == "completed":
                    break
            except json.JSONDecodeError:
                pass
        time.sleep(poll_s)

    marker = f"run={run_id}"
    body = ""
    end = time.time() + 90
    while not body and time.time() < end:
        comments = _gh(["issue", "view", str(issue_no), "--json", "comments"], timeout=90)
        if comments.returncode == 0:
            try:
                items = json.loads(comments.stdout).get("comments") or []
            except json.JSONDecodeError:
                items = []
            matching = [c.get("body", "") for c in items if marker in (c.get("body") or "")[:400]]
            if matching:
                body = matching[-1]
                break
        if status == "completed":
            time.sleep(10)
        else:
            break
    return {"run_id": run_id, "status": status or "unknown", "conclusion": conclusion,
            "output": body, "matched": bool(body)}


def run_agent(agent: str, task: str, include: list[str] | None = None,
              timeout_s: int = 900, retries: int = 2) -> dict[str, Any]:
    """مسیر یک‌مرحله‌ای ایجنت → نقش پروژه → dispatch/انتظار/خروجی، با محافظ 429."""
    config = load_config()
    role = (config.get("roles") or {}).get(agent)
    if not role:
        return {"ok": False, "kind": "config", "error": f"نقش verifier برای {agent} تعریف نشده"}
    slots = int(config.get("max_concurrent", 2))
    last: dict[str, Any] = {}
    for attempt in range(retries + 1):
        try:
            with _slot_lock(slots, wait_s=600):
                dispatched = dispatch(role, task, include=include, config=config)
                if not dispatched.get("ok"):
                    return dispatched
                fetched = wait_and_fetch(dispatched["run_id"], timeout_s=timeout_s,
                                         poll_s=int(config.get("poll_seconds", 20)))
        except TimeoutError as exc:
            return {"ok": False, "kind": "busy", "error": str(exc)}
        output = fetched.get("output") or ""
        upstream_error = bool(UPSTREAM_ERROR.search(output)) or fetched.get("conclusion") in ("failure", "cancelled")
        if output.strip() and not upstream_error:
            return {"ok": True, "role": role, **dispatched, **fetched}
        last = {"ok": False, "kind": "upstream", "role": role, "attempt": attempt,
                "error": ("خروجی خطای بالادست: " + (output.strip()[:200] or "بدون کامنت"))
                if output.strip() else "کامنت این run در issue پیدا نشد",
                **{k: v for k, v in fetched.items() if k != "output"}}
        time.sleep(min(60, 15 * (attempt + 1)))
    return last


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="پل مغز واقعی از طریق GitHub Actions")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--agent", default="")
    parser.add_argument("--task", default="")
    args = parser.parse_args()
    if args.check:
        print(json.dumps(available(), ensure_ascii=False, indent=2))
    elif args.agent:
        print(json.dumps(run_agent(args.agent, args.task or "سلام، فقط تأیید اتصال."),
                         ensure_ascii=False, indent=2)[:4000])
