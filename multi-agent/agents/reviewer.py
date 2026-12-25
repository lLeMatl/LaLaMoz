#!/usr/bin/env python3
"""بازبین مستقل — پروسهٔ جدا از نویسندهٔ کار.

* ورودی: آرتیفکت پاسخ + diff ثبت‌شدهٔ وظیفه.
* خروجی: حکم ساختاریافتهٔ `APPROVE` / `REJECT` با دلیل، در Task Board و صندوق پیام.
* بازبین خودش هم مغز واقعی دارد (AI Gateway)؛ بدون کلید، وظیفه Blocked می‌شود و
  هیچ ادغامی رخ نمی‌دهد.

حکم خودکار کف‌سطح (deterministic gate) پیش از مغز اجرا می‌شود تا حتی بدون مدل هم
نقض قیدهای سخت رد شود: مسیر ممنوع، diff خالی، تست FAIL.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ai_gateway.gateway import AIGateway, GatewayError  # noqa: E402
from ai_gateway.tools import complete_with_tools  # noqa: E402
from agents.agent import agent_spec, load_config, rel, safe_repo_file  # noqa: E402
from agents.workspace import Workspace  # noqa: E402
from shared.bus import Bus  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
MA_ROOT = Path(__file__).resolve().parents[1]

VERDICT = re.compile(r"^\s*VERDICT\s*:\s*(APPROVE|REJECT)\s*$", re.IGNORECASE | re.MULTILINE)


def deterministic_gate(task: dict, bus: Bus, workspace: Workspace) -> tuple[str, str]:
    notes = {}
    try:
        notes = json.loads(task["notes"] or "{}")
    except json.JSONDecodeError:
        notes = {}
    tests = notes.get("tests") or []
    failed = [t for t in tests if t.get("status") == "FAIL"]
    if failed:
        return "REJECT", "تست واقعی شکست خورده: " + ", ".join(t["kind"] for t in failed)
    files = notes.get("files") or []
    if int(task["apply"]) == 1 and not files:
        return "REJECT", "هیچ تغییری اعمال نشده است؛ چیزی برای ادغام نیست"
    if int(task["apply"]) == 0 and not (notes.get("advisory")):
        return "REJECT", "وظیفهٔ مشورتی است ولی خروجی مشورتی ثبت نشده"
    spec = agent_spec(load_config(), task["agent"])
    from agents.agent import allowed_files  # noqa: PLC0415

    violations = workspace.violations(files, allowed_files(task, spec))
    if violations:
        return "REJECT", "نقض محدوده: " + "; ".join(violations)
    return "", ""


def build_review_prompt(task: dict, notes: dict, diff: str, artifact: str) -> list[dict[str, str]]:
    spec = agent_spec(load_config(), task["agent"])
    constraints = (MA_ROOT / "shared" / "constraints.md").read_text(encoding="utf-8")
    tests = json.dumps(notes.get("tests") or [], ensure_ascii=False)
    system = (
        "تو «بازبین مستقل» تیم LaLaMoz هستی و کار ایجنت دیگر را نقد می‌کنی. "
        "سخت‌گیر و مشخص باش؛ هر ایراد با فایل/خط و مسیر اجرا. اگر تغییر با وظیفه نمی‌خواند یا "
        "قید سختی را نقض می‌کند REJECT بده. اگر فقط ایراد جزئی (P2) داری، APPROVE با یادداشت بده.\n\n"
        "در پایان پاسخ دقیقاً یک خط بنویس:\nVERDICT: APPROVE\nیا\nVERDICT: REJECT\n\n" + constraints
    )
    user = f"""# وظیفهٔ {task['task_id']} ({task['title']})
نویسنده: {task['agent']} ({spec['label']})
شرح: {task['description']}
معیار پذیرش: {task['acceptance'] or '—'}
فایل‌های تغییرکرده: {', '.join(notes.get('files') or [])}
تست‌های اجراشده: {tests}

# diff تغییرات
```diff
{diff[:24000]}
```

# پاسخ نویسنده (خلاصه)
{artifact[:8000]}

# قالب
## یافته‌ها
- [P0|P1|P2] فایل:خط — ایراد و مسیر رفع
## پرسش‌ها
## حکم
VERDICT: APPROVE یا VERDICT: REJECT
"""
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="بازبین مستقل LaLaMoz")
    parser.add_argument("--agent", required=True, help="ایجنت بازبین")
    parser.add_argument("--task", required=True)
    parser.add_argument("--run-dir", default=str(MA_ROOT / ".run"))
    parser.add_argument("--mock", action="store_true")
    parser.add_argument("--apply-merge", action="store_true", help="برای تست زیرساخت فقط")
    args = parser.parse_args(argv)

    run_dir = Path(args.run_dir)
    bus = Bus(str(run_dir / "bus.sqlite3"))
    workspace = Workspace(ROOT, run_dir, run_dir / "worktrees")
    task = bus.get_task(args.task)
    if not task:
        raise SystemExit(f"وظیفه یافت نشد: {args.task}")

    bus.event(args.agent, "review_start", args.task)
    verdict, reason = deterministic_gate(task, bus, workspace)
    def _read(rel: str) -> str:
        path = ROOT / rel
        return path.read_text(encoding="utf-8") if rel and path.is_file() else ""

    artifact_path = ""
    for item in bus.artifacts(args.task):
        if item["kind"] == "response":
            artifact_path = item["path"]
    artifact = _read(artifact_path)
    diff = ""
    for item in bus.artifacts(args.task):
        if item["kind"] == "commit":
            diff = _read(item["path"])

    notes = json.loads(task["notes"] or "{}")
    if not verdict:
        if args.mock:
            verdict, reason = "APPROVE", "mock reviewer — فقط تست زیرساخت"
        else:
            gateway = AIGateway(log_path=str(run_dir / "ai-usage.jsonl"))
            if not gateway.ready:
                bus.send(args.agent, "architecture", "blocked", "بازبینی بدون مغز واقعی ممکن نیست (نه *_API_KEY نه verifier)",
                         task_id=args.task, priority="high")
                print(json.dumps({"task": args.task, "verdict": "BLOCKED",
                                  "reason": "هیچ provider واقعی فعال نیست"}, ensure_ascii=False))
                return 2
            try:
                review_prompt = build_review_prompt(task, notes, diff, artifact)
                verifier_task = (
                    f"بازبینی مستقل وظیفهٔ {task['task_id']} ({task['title']}) در LaLaMoz.\n"
                    f"نویسنده: {task['agent']}؛ معیار پذیرش: {task['acceptance'] or '—'}\n"
                    f"فایل‌های تغییرکرده: {', '.join(notes.get('files') or []) or '—'}\n"
                    f"تست‌ها: {json.dumps(notes.get('tests') or [], ensure_ascii=False)[:600]}\n"
                    f"diff: {diff[:2500] or '—'}\n"
                    "قیدهای سخت: بدون تغییر منطق تجاری/aop.state.v1، بدون وابستگی جدید فرانت، مسیرهای ممنوع "
                    "(deploy/, .github/workflows/, index-25-1.html) دست‌نخورده، تست واقعی لازم.\n"
                    "خروجی: ## یافته‌ها با [P0|P1|P2] / ## پرسش‌ها / و در پایان دقیقاً یک خط VERDICT: APPROVE یا VERDICT: REJECT"
                )[:5800]
                try:
                    selected_tools = json.loads(task.get("tools") or "[]")
                except (TypeError, json.JSONDecodeError):
                    selected_tools = []
                if gateway.providers:
                    result = complete_with_tools(
                        gateway, args.agent, review_prompt, tool_ids=selected_tools, root=ROOT,
                        temperature=0.1, max_tokens=2048, timeout_s=120, max_retries=1,
                        include_files=[f for f in (notes.get("files") or [])[:3] if safe_repo_file(f)],
                    )
                else:
                    result = gateway.complete(args.agent, review_prompt,
                                              temperature=0.1, max_tokens=2048,
                                              verifier_task=verifier_task,
                                              include_files=[f for f in (notes.get("files") or [])[:3]
                                                             if safe_repo_file(f)])
            except GatewayError as exc:
                bus.send(args.agent, "architecture", "blocked", f"بازبینی شکست خورد: {exc}",
                         task_id=args.task, priority="high")
                print(json.dumps({"task": args.task, "verdict": "BLOCKED", "reason": str(exc)},
                                 ensure_ascii=False))
                return 2
            text = result.text
            if not result.text.strip() or result.provider.startswith("VERIFIER") and "````" not in result.text:
                pass
            out = run_dir / "artifacts" / f"{args.task}.review.{args.agent}.md"
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(f"# بازبینی {args.task} توسط {args.agent}\n\n{text}\n", encoding="utf-8")
            bus.record_artifact(args.agent, "review", rel(out), args.task,
                                {"provider": result.provider, "model": result.model})
            match = VERDICT.search(text)
            verdict = match.group(1).upper() if match else "REJECT"
            reason = "حکم مدل بازبین" + ("" if match else " (خط VERDICT پیدا نشد → محافظه‌کارانه REJECT)")

    outcome = {"task": args.task, "reviewer": args.agent, "verdict": verdict, "reason": reason}
    if verdict == "APPROVE":
        # فقط در تست زیرساخت mock، ادغام همین‌جا انجام می‌شود؛ در مسیر واقعی Orchestrator ادغام می‌کند.
        if args.mock and args.apply_merge:
            commit = ""
            for item in bus.artifacts(args.task):
                if item["kind"] == "commit":
                    commit = json.loads(item["meta"]).get("commit", "")
            if commit:
                try:
                    workspace.merge_commit(commit, args.task, task["agent"])
                    outcome["merged"] = True
                except Exception as exc:  # noqa: BLE001
                    outcome["merged"] = False
                    outcome["merge_error"] = str(exc)[:300]
        bus.set_status(args.task, "review", test_result=task["test_result"] or "—")
        bus.send(args.agent, "orchestrator", "review_result", f"{args.task}: APPROVE — {reason}",
                 task_id=args.task, priority=task["priority"])
        code = 0
    else:
        bus.set_status(args.task, "failed", notes=(task["notes"] or "")[:800] + f" | review: {reason}"[:500])
        bus.send(args.agent, task["agent"], "rework_request", f"{args.task}: REJECT — {reason}",
                 task_id=args.task, priority="high")
        bus.send(args.agent, "orchestrator", "review_result", f"{args.task}: REJECT — {reason}",
                 task_id=args.task, priority=task["priority"])
        code = 1
    print(json.dumps(outcome, ensure_ascii=False, indent=2))
    return code


if __name__ == "__main__":
    raise SystemExit(main())
