#!/usr/bin/env python3
"""CLI یکپارچهٔ تیم محلی LaLaMoz.

    python3 multi-agent/scripts/cli.py doctor            # محیط + providerها + تست واقعی کم‌هزینه
    python3 multi-agent/scripts/cli.py plan              # ثبت طرح وظایف در Task Board
    python3 multi-agent/scripts/cli.py run [--roll 1]    # اجرای Orchestrator با ایجنت‌های واقعی
    python3 multi-agent/scripts/cli.py status            # وضعیت Task Board و پیام‌ها
    python3 multi-agent/scripts/cli.py inbox <agent>     # صندوق پیام یک ایجنت
    python3 multi-agent/scripts/cli.py add-task --json '{...}'
    python3 multi-agent/scripts/cli.py report            # چاپ گزارش آخر
    python3 multi-agent/scripts/cli.py assist --task "..." # تیم/اسکیل/ابزار خودکار
    python3 multi-agent/scripts/cli.py agents|tools       # فهرست اجنت‌ها و قابلیت‌ها
    python3 multi-agent/scripts/cli.py daemon             # API محلی صف‌دار
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

MA_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(MA_ROOT))

from ai_gateway.gateway import AIGateway  # noqa: E402
from shared.bus import Bus  # noqa: E402

ROOT = MA_ROOT.parent
RUN_DIR = Path(os.environ.get("MA_RUN_DIR") or (MA_ROOT / ".run")).expanduser().resolve()


def cmd_doctor(args) -> int:
    info = {}
    info["os"] = subprocess.run(["uname", "-a"], capture_output=True, text=True).stdout.strip()
    info["python"] = sys.version.split()[0]
    info["node"] = subprocess.run(["node", "--version"], capture_output=True, text=True).stdout.strip()
    info["git"] = subprocess.run(["git", "--version"], capture_output=True, text=True).stdout.strip()
    info["cpus"] = __import__("os").cpu_count()
    gateway = AIGateway(log_path=str(RUN_DIR / "ai-usage.jsonl"))
    info["providers"] = gateway.describe()
    info["gateway_ready"] = gateway.ready
    probe = None
    if gateway.ready:
        probe = gateway.probe(timeout_s=30)
        info["probe"] = probe
    print(json.dumps(info, ensure_ascii=False, indent=2))
    return 0 if gateway.ready and (probe or {}).get("ok") else 3


def cmd_plan(args) -> int:
    from orchestrator.scheduler import Orchestrator  # noqa: PLC0415

    orch = Orchestrator(plan_path=Path(args.plan) if args.plan else None, run_dir=RUN_DIR)
    tasks = orch.load_plan()
    print(json.dumps({"plan": str(orch.plan_path), "tasks": len(tasks),
                      "by_agent": {t["agent"]: sum(1 for x in tasks if x["agent"] == t["agent"])
                                   for t in tasks}}, ensure_ascii=False, indent=2))
    return 0


def cmd_run(args) -> int:
    cmd = [sys.executable, str(MA_ROOT / "orchestrator" / "scheduler.py"),
           "--run-dir", str(RUN_DIR), "--time-budget", str(args.time_budget)]
    if args.plan:
        cmd += ["--plan", args.plan]
    if args.mock:
        cmd.append("--mock")
    if args.dry_run:
        cmd.append("--dry-run")
    if args.roll:
        cmd += ["--max-rolls", str(args.roll)]
    if args.report:
        cmd += ["--report", args.report]
    return subprocess.call(cmd, cwd=str(ROOT))


def cmd_status(args) -> int:
    bus = Bus(str(RUN_DIR / "bus.sqlite3"))
    print(json.dumps(bus.summary(), ensure_ascii=False, indent=2))
    rows = []
    for task in bus.tasks():
        rows.append(f"{task['task_id']:<10} {task['status']:<10} {task['agent']:<13} "
                    f"{task['priority']:<8} {task['test_result'] or '—':<24} {task['title'][:52]}")
    print("\n".join(rows))
    if bus.events(5):
        print("\nآخرین رویدادها:")
        for event in bus.events(5):
            print(f"  {event['agent']}: {event['kind']} {event['detail'][:90]}")
    return 0


def cmd_inbox(args) -> int:
    bus = Bus(str(RUN_DIR / "bus.sqlite3"))
    for message in bus.inbox(args.agent, unread_only=not args.all, limit=args.limit):
        print(f"[{message['ts']}] {message['sender']} → {message['recipient']} "
              f"({message['type']}, {message['priority']}) {message['task_id']}\n  {message['body'][:600]}")
    return 0


def cmd_add_task(args) -> int:
    bus = Bus(str(RUN_DIR / "bus.sqlite3"))
    payload = json.loads(args.json)
    bus.add_task(payload)
    print(f"task {payload['task_id']} ثبت شد")
    return 0


def cmd_report(args) -> int:
    path = Path(args.path) if args.path else RUN_DIR / "report.json"
    if not path.is_file():
        print(f"گزارشی نیست: {path}")
        return 1
    print(path.read_text(encoding="utf-8"))
    return 0


def cmd_assist(args) -> int:
    from orchestrator.autoteam import plan_prompt

    run_dir = Path(args.run_dir).expanduser().resolve()
    plan = plan_prompt(args.task, run_dir=run_dir, apply=args.apply, max_agents=args.max_agents)
    plans = run_dir / "plans"
    plans.mkdir(parents=True, exist_ok=True)
    stamp = __import__("time").time_ns()
    plan_path = plans / f"prompt-{stamp}.json"
    plan_path.write_text(json.dumps(plan, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    try:
        plan_path.chmod(0o600)
    except OSError:
        pass
    print(json.dumps({
        "plan": str(plan_path), "agents": plan["agents"], "skills": plan["skills"],
        "tools": plan["tools"], "apply": plan["apply"],
        "note": "پیش‌فرض فقط پیشنهاد است؛ برای اعمال تغییرات --apply لازم است.",
    }, ensure_ascii=False, indent=2))
    if args.plan_only:
        return 0
    command = [sys.executable, str(MA_ROOT / "orchestrator" / "scheduler.py"),
               "--plan", str(plan_path), "--run-dir", str(run_dir),
               "--time-budget", str(args.time_budget), "--max-rolls", str(args.max_rolls)]
    if args.mock:
        command.append("--mock")
    if args.report:
        command += ["--report", args.report]
    return subprocess.call(command, cwd=str(ROOT), env={**__import__("os").environ, "MA_RUN_DIR": str(run_dir)})


def cmd_catalog(args) -> int:
    from orchestrator.autoteam import catalog
    from ai_gateway.tools import FAMILIES, tool_health

    data = catalog()
    data["families"] = FAMILIES
    data["health"] = tool_health()
    print(json.dumps(data, ensure_ascii=False, indent=2))
    return 0


def cmd_daemon(args) -> int:
    from runtime.daemon import serve
    return serve(host=args.host, port=args.port, run_dir=Path(args.run_dir).expanduser().resolve())


def cmd_install_service(args) -> int:
    flag = "--uninstall" if args.action == "uninstall" else "--install"
    return subprocess.call([sys.executable, str(MA_ROOT / "scripts" / "install_service.py"), flag], cwd=str(ROOT))


def cmd_submit(args) -> int:
    from runtime.daemon import TOKEN_PATH

    task = args.task if args.task is not None else sys.stdin.read()
    if not task.strip():
        print("prompt خالی است", file=sys.stderr)
        return 2
    token_path = Path(os.environ.get("MA_CONFIG_DIR") or TOKEN_PATH.parent) / TOKEN_PATH.name
    try:
        token = token_path.read_text(encoding="utf-8").strip()
    except OSError:
        print("سرویس اجرا نشده یا token محلی موجود نیست؛ daemon را ابتدا راه‌اندازی کنید.", file=sys.stderr)
        return 3
    payload = json.dumps({"task": task, "apply": args.apply, "max_agents": args.max_agents}).encode("utf-8")
    request = urllib.request.Request(
        f"http://127.0.0.1:{args.port}/v1/tasks", data=payload,
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + token}, method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            print(response.read().decode("utf-8", errors="replace"))
        return 0
    except Exception:  # noqa: BLE001 — token و جزئیات درخواست هرگز چاپ نشود
        print("ارسال prompt به daemon محلی ناموفق بود؛ وضعیت سرویس/پورت را بررسی کنید.", file=sys.stderr)
        return 4


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="تیم چندایجنتی محلی LaLaMoz")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("doctor").set_defaults(func=cmd_doctor)

    plan = sub.add_parser("plan")
    plan.add_argument("--plan", default="")
    plan.set_defaults(func=cmd_plan)

    run = sub.add_parser("run")
    run.add_argument("--plan", default="")
    run.add_argument("--roll", type=int, default=0)
    run.add_argument("--mock", action="store_true")
    run.add_argument("--dry-run", action="store_true")
    run.add_argument("--time-budget", type=int, default=3600)
    run.add_argument("--report", default="")
    run.set_defaults(func=cmd_run)

    sub.add_parser("status").set_defaults(func=cmd_status)

    inbox = sub.add_parser("inbox")
    inbox.add_argument("agent")
    inbox.add_argument("--all", action="store_true")
    inbox.add_argument("--limit", type=int, default=20)
    inbox.set_defaults(func=cmd_inbox)

    add = sub.add_parser("add-task")
    add.add_argument("--json", required=True)
    add.set_defaults(func=cmd_add_task)

    report = sub.add_parser("report")
    report.add_argument("--path", default="")
    report.set_defaults(func=cmd_report)

    assist = sub.add_parser("assist", help="ساخت تیم خودکار و اجرای تخصصی task")
    assist.add_argument("--task", required=True, help="prompt اصلی کاربر")
    assist.add_argument("--apply", action="store_true", help="اجازهٔ patch/merge پس از تست و review")
    assist.add_argument("--plan-only", action="store_true", help="فقط plan بساز؛ مدل فراخوانی نمی‌شود")
    assist.add_argument("--mock", action="store_true", help="فقط تست زیرساخت؛ پاسخ mock هرگز واقعی نیست")
    assist.add_argument("--max-agents", type=int, default=4)
    assist.add_argument("--max-rolls", type=int, default=2)
    assist.add_argument("--time-budget", type=int, default=3600)
    assist.add_argument("--run-dir", default=str(RUN_DIR))
    assist.add_argument("--report", default="")
    assist.set_defaults(func=cmd_assist)

    agents = sub.add_parser("agents", help="فهرست agentها، skillها، toolها و availability")
    agents.set_defaults(func=cmd_catalog)
    tools = sub.add_parser("tools", help="فهرست capabilityهای واقعی و نیازمند setup")
    tools.set_defaults(func=cmd_catalog)

    daemon = sub.add_parser("daemon", help="سرویس promptهای محلی و پایدار")
    daemon.add_argument("--host", default="127.0.0.1")
    daemon.add_argument("--port", type=int, default=8765)
    daemon.add_argument("--run-dir", default=str(RUN_DIR))
    daemon.set_defaults(func=cmd_daemon)

    service = sub.add_parser("service", help="نصب/حذف سرویس دائمی systemd --user")
    service.add_argument("action", choices=("install", "uninstall"))
    service.set_defaults(func=cmd_install_service)

    submit = sub.add_parser("submit", help="ارسال prompt به صف پایدار daemon محلی")
    submit.add_argument("--task", default=None, help="prompt (در غیر این صورت از stdin خوانده می‌شود)")
    submit.add_argument("--apply", action="store_true", help="اجازهٔ patch/merge پس از review و تست")
    submit.add_argument("--max-agents", type=int, default=4)
    submit.add_argument("--port", type=int, default=8765)
    submit.set_defaults(func=cmd_submit)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
