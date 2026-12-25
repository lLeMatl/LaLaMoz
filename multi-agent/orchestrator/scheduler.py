#!/usr/bin/env python3
"""Orchestrator — مدیریت چرخهٔ کامل تیم ۹ ایجنتی.

این حلقه، نه با «شبیه‌سازی»، بلکه با فرایندهای واقعی کار می‌کند:
* هر وظیفه یک پروسهٔ ایجنت مستقل (`agents/agent.py`) و یک پروسهٔ بازبین
  (`agents/reviewer.py`) می‌گیرد — موازی، تا سقف `max_parallel_agents`.
* فرایندهای هم‌زمان واقعاً با `subprocess.Popen` اجرا می‌شوند؛ خروجی هر کدام
  جدا در `logs/` ذخیره می‌شود.
* شکست: تلاش مجدد محدود (`max_task_attempts`)، سپس failed و پیام به مدیر.
* ادغام: فقط بعد از review APPROVE + تست سبز، از مسیر worktree → cherry-pick.
* هیچ حلقهٔ بی‌نهایتی نیست: سقف roll، سقف زمان و سقف تلاش.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from agents.agent import agent_spec, load_config, run_tests  # noqa: E402
from agents.workspace import Workspace, tree_snapshot  # noqa: E402
from shared.bus import Bus  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
MA_ROOT = Path(__file__).resolve().parents[1]
PY = sys.executable


@dataclass
class Running:
    task_id: str
    agent: str
    kind: str  # agent | reviewer
    proc: subprocess.Popen
    started: float
    log_path: Path


class Orchestrator:
    def __init__(self, plan_path: Path | None = None, run_dir: Path | None = None,
                 mock: bool = False, dry_run: bool = False, roll: int = 0):
        self.config = load_config()
        self.orch_cfg = self.config["orchestrator"]
        self.run_dir = run_dir or (MA_ROOT / ".run")
        self.run_dir.mkdir(parents=True, exist_ok=True)
        (self.run_dir / "logs").mkdir(exist_ok=True)
        self.bus = Bus(str(self.run_dir / "bus.sqlite3"))
        self.workspace = Workspace(ROOT, self.run_dir, self.run_dir / "worktrees")
        self.plan_path = plan_path or (MA_ROOT / "config" / "task-plan.json")
        self.mock = mock
        self.dry_run = dry_run
        self.roll = roll
        self.running: dict[int, Running] = {}
        self.events: list[dict[str, Any]] = []

    # ------------------------------------------------------------ logging
    def log(self, message: str) -> None:
        line = f"[{time.strftime('%H:%M:%S')}] {message}"
        print(line, flush=True)
        self.events.append({"ts": int(time.time()), "message": message})

    # ---------------------------------------------------------------- plan
    def load_plan(self) -> list[dict[str, Any]]:
        if not self.plan_path.is_file():
            raise SystemExit(f"طرح وظایف یافت نشد: {self.plan_path}")
        data = json.loads(self.plan_path.read_text(encoding="utf-8"))
        tasks = data.get("tasks", [])
        for task in tasks:
            spec = agent_spec(self.config, task["agent"])
            task.setdefault("reviewer", self._pick_reviewer(task, spec))
            task.setdefault("status", "pending")
            self.bus.add_task(task)
        return tasks

    def _pick_reviewer(self, task: dict[str, Any], spec: dict[str, Any]) -> str:
        own = spec["key"]
        for candidate in spec.get("reviews") or []:
            if candidate != own:
                return candidate
        for candidate in ("architecture", "qa", "security"):
            if candidate != own:
                return candidate
        return "architecture"

    # ---------------------------------------------------------------- run
    def preflight(self) -> dict[str, Any]:
        info = {
            "python": sys.version.split()[0],
            "node": subprocess.run(["node", "--version"], capture_output=True, text=True).stdout.strip(),
            "git": subprocess.run(["git", "--version"], capture_output=True, text=True).stdout.strip(),
            "os": os.uname().sysname + " " + os.uname().release,
            "cpus": os.cpu_count(),
            "session_branch": self.workspace.session_branch(),
            "session_commit": self.workspace.session_commit(),
            "worktree_root": str(self.run_dir / "worktrees"),
        }
        providers = {}
        try:
            from ai_gateway.gateway import AIGateway  # noqa: PLC0415

            gateway = AIGateway(log_path=str(self.run_dir / "ai-usage.jsonl"))
            providers = {"ready": gateway.ready, "providers": gateway.describe()}
        except Exception as exc:  # noqa: BLE001
            providers = {"ready": False, "error": str(exc)}
        info["ai"] = providers
        return info

    def run(self, max_rolls: int | None = None, time_budget_s: int = 3600) -> dict[str, Any]:
        max_rolls = max_rolls if max_rolls is not None else int(self.orch_cfg.get("max_rolls", 3))
        budget = int(self.orch_cfg.get("max_parallel_agents", 3))
        # سقف هم‌زمانی بالادست: ۲ درخواست هم‌زمان (خطای واقعی 429 مشاهده شد).
        # ایجنت‌های هم‌زمان بیشتر یعنی slot های verifier در صف می‌مانند؛ بدون فایده.
        budget = max(1, min(budget, int(__import__("os").environ.get("MA_MAX_PARALLEL", "2"))))
        started = time.time()
        self.load_plan()
        snapshot = tree_snapshot(ROOT)
        self.log(f"پایه: {self.workspace.session_branch()} @ {self.workspace.session_commit()[:9]}")

        for roll in range(max_rolls):
            self.log(f"=== دور {roll + 1}/{max_rolls} ===")
            idle_rounds = 0
            while True:
                if time.time() - started > time_budget_s:
                    self.log("بودجهٔ زمانی تمام شد — توقف کنترل‌شده")
                    break
                self._reap()
                ready = self.bus.ready_tasks(limit=10)
                slots = budget - len(self.running)
                if ready and slots > 0:
                    for task in ready:
                        if slots <= 0:
                            break
                        if any(r.task_id == task["task_id"] for r in self.running.values()):
                            continue
                        attempts = int(task["attempts"])
                        if attempts >= int(self.orch_cfg.get("max_task_attempts", 3)):
                            self.bus.set_status(task["task_id"], "failed",
                                                notes=(task["notes"] or "") + " | سقف تلاش تمام شد")
                            self.log(f"× {task['task_id']} — سقف تلاش")
                            continue
                        self.bus.bump_attempt(task["task_id"])
                        self._spawn_agent(task)
                        slots -= 1
                        idle_rounds = 0
                    continue
                review_ready = [t for t in self.bus.tasks(status="review")
                                if not any(r.task_id == t["task_id"] for r in self.running.values())]
                if review_ready and slots > 0:
                    for task in review_ready:
                        if slots <= 0:
                            break
                        self._spawn_reviewer(task)
                        slots -= 1
                        idle_rounds = 0
                    continue
                if not self.running:
                    idle_rounds += 1
                    if idle_rounds >= 2:
                        break
                time.sleep(1.0)
            self._reap()
            pending = self.bus.tasks(status="pending")
            if not pending and not self.running:
                self.log("همهٔ وظایف به وضعیت نهایی رسیدند")
                break
            if pending:
                self.log(f"{len(pending)} وظیفه هنوز pending است — دور بعدی")
                for task in pending:
                    self.bus.set_status(task["task_id"], "pending")

        self._reap(force=True)
        changed = self._external_changes(snapshot)
        report = self.build_report(started, changed)
        return report

    # ------------------------------------------------------------- spawn
    def _spawn_agent(self, task: dict[str, Any]) -> None:
        log_path = self.run_dir / "logs" / f"{task['task_id']}.{task['agent']}.log"
        cmd = [PY, str(MA_ROOT / "agents" / "agent.py"), "--agent", task["agent"],
               "--task", task["task_id"], "--run-dir", str(self.run_dir)]
        if self.mock:
            cmd.append("--mock")
        if self.dry_run:
            self.log(f"→ (dry-run) {task['task_id']} :: {task['agent']}")
            return
        self.bus.set_status(task["task_id"], "assigned")
        handle = open(log_path, "w", encoding="utf-8")
        proc = subprocess.Popen(cmd, cwd=str(ROOT), stdout=handle, stderr=subprocess.STDOUT,
                                env=self._env())
        self.running[proc.pid] = Running(task["task_id"], task["agent"], "agent", proc, time.time(), log_path)
        self.log(f"▶ {task['task_id']} :: {task['agent']} (pid {proc.pid})")

    def _spawn_reviewer(self, task: dict[str, Any]) -> None:
        reviewer = task["reviewer"] or self._pick_reviewer(task, agent_spec(self.config, task["agent"]))
        if reviewer == task["agent"]:  # بازبینی خود ممنوع (حتی اگر در طرح اشتباه ثبت شده باشد)
            reviewer = self._pick_reviewer(task, agent_spec(self.config, task["agent"]))
            self.bus.set_status(task["task_id"], "review", notes=(task["notes"] or "") + " | reviewer reassigned")
            self.log(f"! {task['task_id']} reviewer reassigned → {reviewer}")
        log_path = self.run_dir / "logs" / f"{task['task_id']}.review.{reviewer}.log"
        cmd = [PY, str(MA_ROOT / "agents" / "reviewer.py"), "--agent", reviewer,
               "--task", task["task_id"], "--run-dir", str(self.run_dir)]
        if self.mock:
            cmd.append("--mock")
        if self.dry_run:
            self.log(f"→ (dry-run) review {task['task_id']} :: {reviewer}")
            return
        handle = open(log_path, "w", encoding="utf-8")
        proc = subprocess.Popen(cmd, cwd=str(ROOT), stdout=handle, stderr=subprocess.STDOUT,
                                env=self._env())
        self.running[proc.pid] = Running(task["task_id"], reviewer, "reviewer", proc, time.time(), log_path)
        self.log(f"◎ review {task['task_id']} :: {reviewer} (pid {proc.pid})")

    def _env(self) -> dict[str, str]:
        env = dict(os.environ)
        env["PYTHONPATH"] = str(MA_ROOT)
        env["PYTHONUNBUFFERED"] = "1"
        env["MA_RUN_DIR"] = str(self.run_dir.resolve())
        return env

    # -------------------------------------------------------------- reap
    def _reap(self, force: bool = False) -> None:
        for pid, running in list(self.running.items()):
            code = running.proc.poll()
            if code is None:
                if not force:
                    continue
                running.proc.terminate()
                try:
                    running.proc.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    running.proc.kill()
                code = -9
            self.running.pop(pid, None)
            task = self.bus.get_task(running.task_id)
            self.log(f"■ {running.task_id} :: {running.agent} ({running.kind}) exit={code} "
                     f"{int(time.time() - running.started)}s")
            self.bus.event(running.agent, f"{running.kind}_exit", f"{running.task_id} code={code}")
            if not task:
                continue
            if running.kind == "reviewer" and task["status"] == "review":
                if code == 0 and not int(task["apply"]):
                    # Advisory plans are reviewable deliverables, not merge candidates.
                    self.bus.set_status(running.task_id, "completed",
                                        test_result=task["test_result"] or "—",
                                        notes=(task["notes"] or "") + " | advisory reviewed; no files applied")
                elif code == 0:
                    merged = self._merge(task)
                    if merged.get("ok"):
                        self.bus.set_status(running.task_id, "completed",
                                            test_result=task["test_result"] or "—",
                                            notes=(task["notes"] or "") + " | merged")
                    else:
                        self.bus.set_status(running.task_id, "failed", notes=(task["notes"] or "") + " | merge: " + merged["reason"][:400])
                elif code == 2:
                    self.bus.set_status(running.task_id, "blocked")
            if running.kind == "agent" and task["status"] in ("running", "assigned") and code != 0:
                # پروسه بدون ثبت وضعیت مرد → بازگشت به pending برای تلاش محدود بعدی
                self.bus.set_status(running.task_id, "pending",
                                    notes=(task["notes"] or "") + f" | exit {code}")

    def _merge(self, task: dict[str, Any]) -> dict[str, Any]:
        notes = json.loads(task["notes"] or "{}")
        files = notes.get("files") or []
        if not files:
            return {"ok": False, "reason": "فایلی برای ادغام نیست"}
        commit = ""
        for item in self.bus.artifacts(task["task_id"]):
            if item["kind"] == "commit":
                commit = json.loads(item["meta"]).get("commit", "")
        if not commit:
            return {"ok": False, "reason": "commit ایجنت ثبت نشده"}
        try:
            new = self.workspace.merge_commit(commit, task["task_id"], task["agent"])
        except Exception as exc:  # noqa: BLE001
            subprocess.run(["git", "cherry-pick", "--abort"], cwd=str(ROOT), capture_output=True)
            return {"ok": False, "reason": f"تعارض ادغام: {exc}"}
        # پس از ادغام: تست واقعی روی کد ادغام‌شده
        kinds = []
        if any(f.endswith((".js", ".mjs")) for f in files):
            kinds.append("node-check")
        if any(f.startswith("backend/") for f in files):
            kinds.append("backend-tests")
        results = [run_tests(kind) for kind in kinds]
        failed = [r for r in results if r["status"] == "FAIL"]
        self.bus.record_artifact(task["agent"], "merge",
                                 str((self.run_dir / "logs")),
                                 task["task_id"], {"commit": new, "post_tests": results})
        if failed:
            subprocess.run(["git", "reset", "--hard", "HEAD~1"], cwd=str(ROOT), capture_output=True)
            return {"ok": False, "reason": "تست پس از ادغام شکست خورد؛ ادغام برگشت"}
        self.bus.event(task["agent"], "merged", f"{task['task_id']} → {new[:9]}")
        self.log(f"✔ merge {task['task_id']} → {new[:9]} (تست‌های بعد از ادغام: "
                 f"{'; '.join(r['kind'] + '=' + r['status'] for r in results) or '—'})")
        return {"ok": True, "commit": new, "tests": results}

    # ------------------------------------------------------------ report
    def _external_changes(self, snapshot: dict[str, float]) -> list[str]:
        now = tree_snapshot(ROOT)
        return sorted([p for p, m in now.items() if snapshot.get(p) != m])[:100]

    def build_report(self, started: float, changed: list[str]) -> dict[str, Any]:
        summary = self.bus.summary()
        tasks = self.bus.tasks()
        providers = {}
        usage_path = self.run_dir / "ai-usage.jsonl"
        if usage_path.is_file():
            for line in usage_path.read_text(encoding="utf-8").splitlines():
                try:
                    rec = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if rec.get("ok"):
                    providers.setdefault(rec["agent"], {"provider": rec["provider"], "model": rec["model"]})
        report = {
            "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "run_dir": str(self.run_dir),
            "session_branch": self.workspace.session_branch(),
            "head": self.workspace.session_commit(),
            "duration_s": int(time.time() - started),
            "mode": "mock" if self.mock else "real",
            "summary": summary,
            "agents_used": sorted({t["agent"] for t in tasks}),
            "providers_by_agent": providers,
            "tasks": [
                {k: t[k] for k in ("task_id", "title", "agent", "reviewer", "status", "priority",
                                   "attempts", "test_result")}
                for t in tasks
            ],
            "files_changed_vs_start": changed,
            "events": self.events[-60:],
        }
        return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Orchestrator تیم LaLaMoz")
    parser.add_argument("--plan", default="")
    parser.add_argument("--run-dir", default=str(MA_ROOT / ".run"))
    parser.add_argument("--mock", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--preflight", action="store_true")
    parser.add_argument("--max-rolls", type=int, default=None)
    parser.add_argument("--time-budget", type=int, default=3600)
    parser.add_argument("--report", default="")
    args = parser.parse_args(argv)

    orch = Orchestrator(plan_path=Path(args.plan) if args.plan else None,
                        run_dir=Path(args.run_dir), mock=args.mock, dry_run=args.dry_run)
    if args.preflight:
        print(json.dumps(orch.preflight(), ensure_ascii=False, indent=2))
        return 0
    report = orch.run(max_rolls=args.max_rolls, time_budget_s=args.time_budget)
    out = Path(args.report) if args.report else (orch.run_dir / "report.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report["summary"], ensure_ascii=False, indent=2))
    print(f"report → {out}")
    incomplete = [t for t in report["tasks"] if t["status"] not in ("completed", "failed")]
    return 0 if not incomplete else 1


if __name__ == "__main__":
    raise SystemExit(main())
