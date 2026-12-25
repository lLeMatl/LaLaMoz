#!/usr/bin/env python3
"""فرایند مستقل یک ایجنت.

هر ایجنت یک پروسهٔ جدا (python -m multi-agent.agents.agent --agent <key>) است که:
1. صندوق پیام خودش را می‌خواند (ارتباط بین‌ایجنت).
2. وظیفهٔ تخصیص‌یافته را از Task Board برمی‌دارد و وضعیت را running می‌کند.
3. Context خودش را از فایل‌های مرتبط می‌سازد (سقف کاراکتر).
4. با مغز API (AI Gateway) کار می‌کند — بدون کلید، متوقف و Blocked می‌شود.
5. آرتیفکت (پاسخ خام + پیشنهاد پچ) را ذخیره می‌کند و تست واقعی را اجرا می‌کند.
6. نتیجه را به Orchestrator/بازبین پیام می‌دهد.

هیچ Mock‌ای در مسیر مغز نیست؛ `--mock` فقط برای تست زیرساخت است و صریح برچسب می‌خورد.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

# اجرای مستقیم فایل → root مسیر multi-agent را روی sys.path بگذار
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ai_gateway.gateway import AIGateway, GatewayError, redact  # noqa: E402
from ai_gateway.tools import complete_with_tools  # noqa: E402
from agents.workspace import Workspace  # noqa: E402
from shared.bus import Bus  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
MA_ROOT = Path(__file__).resolve().parents[1]


def rel(path: Path) -> str:
    """مسیر نسبی امن برای ثبت در Bus (workdir ممکن است نسبی باشد)."""
    try:
        return str(Path(path).resolve().relative_to(ROOT))
    except ValueError:
        return str(Path(path))

#: ماژول‌های پروژه با نسخه/تاریخ؛ در Context ایجنت بسته به حوزه می‌آید
AREA_HINTS = {
    "architecture": ["README.md", "AGENTS.md", "docs/backend/architecture.md", "backend/config/urls.py"],
    "frontend": ["index.html", "assets/css/app.css"],
    "backend": ["backend/config/urls.py", "backend/apps/appstate/views.py", "backend/apps/appstate/services.py"],
    "ai_chat": ["assets/js/ai-fast-chat.js", "backend/apps/aiproxy/views.py"],
    "database": ["backend/apps/appstate/models.py", "backend/apps/accounts/models.py"],
    "ui_ux": ["assets/css/app.css", "assets/css/responsive-ux.css"],
    "performance": ["assets/js/app.js"],
    "security": ["backend/config/settings/base.py", "backend/apps/aiproxy/views.py"],
    "qa": ["scripts/test_chat_runtime.mjs"],
}


def load_config() -> dict[str, Any]:
    """Load the stable team plus the 21 reusable dev-agent personas."""
    config = json.loads((MA_ROOT / "config" / "agents.json").read_text(encoding="utf-8"))
    role_file = ROOT / "scripts" / "agents" / "roles.py"
    if role_file.is_file():
        import importlib.util

        loader = importlib.util.spec_from_file_location("lalamoz_dev_agent_roles", role_file)
        module = importlib.util.module_from_spec(loader)
        loader.loader.exec_module(module)
        parents = {
            "planner": "architecture", "builder": "frontend", "reviewer": "security",
            "qa": "qa", "tester": "qa", "docs": "architecture", "security": "security",
            "architect": "architecture", "researcher": "architecture",
            "visual-auditor": "ui_ux", "a11y": "ui_ux", "sync-auditor": "backend",
            "api-contract": "backend", "projection-integrity": "backend",
            "release-readiness": "qa", "perf-auditor": "performance",
            "i18n-auditor": "ui_ux", "data-auditor": "database",
            "cost-auditor": "ai_chat", "observability": "backend",
            "dependency-auditor": "architecture",
        }
        existing = {item["key"] for item in config["agents"]}
        for role_key, role in module.ROLES.items():
            if role_key in existing:
                continue
            parent_key = parents.get(role_key, "architecture")
            parent = next(item for item in config["agents"] if item["key"] == parent_key)
            config["agents"].append({
                "key": role_key, "role": role_key, "label": role["label"],
                "writes": parent["writes"], "reviews": parent["reviews"],
                "task_types": [role_key], "temperature": parent.get("temperature", 0.2),
                "system": role["system"],
            })
    return config


def agent_spec(config: dict[str, Any], key: str) -> dict[str, Any]:
    for spec in config["agents"]:
        if spec["key"] == key:
            return spec
    # Auto-generated personas are persisted per run, but can only inherit a
    # known role's permissions. No generated data can widen write scopes.
    run_dir = Path(os.environ.get("MA_RUN_DIR") or (MA_ROOT / ".run"))
    profiles = run_dir / "generated-agents.json"
    if profiles.is_file():
        try:
            rows = json.loads(profiles.read_text(encoding="utf-8"))
            row = rows.get(key) if isinstance(rows, dict) else None
            if isinstance(row, dict) and row.get("parent_key") in {s["key"] for s in config["agents"]}:
                parent = next(s for s in config["agents"] if s["key"] == row["parent_key"])
                specialty = str(row.get("specialty") or "task specialist")[:120]
                return {
                    **parent, "key": key,
                    "label": str(row.get("label") or "ایجنت تخصصی")[:80],
                    "system": parent["system"] + "\n\nتخصص خودکار این اجرا: " + specialty,
                    "area_key": parent["key"],
                    "auto_generated": True,
                }
        except (OSError, json.JSONDecodeError, AttributeError):
            pass
    raise SystemExit(f"ایجنت ناشناخته: {key}")


def safe_repo_file(rel_path: str) -> Path | None:
    """Resolve only non-secret files inside the checkout before context/API upload."""
    raw = str(rel_path or "").replace("\\", "/")
    if not raw or len(raw) > 500:
        return None
    candidate = (ROOT / raw).resolve()
    try:
        relative = candidate.relative_to(ROOT.resolve())
    except ValueError:
        return None
    name = relative.as_posix().lower()
    if ".git" in relative.parts or name == ".env" or name.startswith(".env."):
        return None
    if relative.name.lower().endswith((".pem", ".key", ".p12", ".pfx", ".ppk", ".keystore")):
        return None
    if relative.name.lower().startswith(("id_rsa", "id_ed25519", "id_ecdsa")):
        return None
    return candidate if candidate.is_file() else None


def read_bounded(path: Path, limit: int = 40000) -> str:
    try:
        data = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    if len(data) <= limit:
        return data
    head = data[: int(limit * 0.7)]
    tail = data[-int(limit * 0.3):]
    return f"{head}\n\n… [{len(data) - limit} نویسه حذف شد] …\n\n{tail}"


def build_context(task: dict[str, Any], spec: dict[str, Any], budget: int) -> str:
    """Context متمرکز: وظیفه + قیدها + سرصفحهٔ فایل‌های مرتبط + پیام‌های دریافتی."""
    files = json.loads(task["files"] or "[]") or AREA_HINTS.get(spec.get("area_key", spec["key"]), [])
    chunks: list[str] = []
    used = 0
    for rel in files:
        path = safe_repo_file(rel)
        if not path:
            chunks.append(f"### {rel}\n(فایل خارج از محدوده یا حساس است؛ در Context قرار نگرفت)")
            continue
        body = read_bounded(path, limit=18000)
        block = f"### {rel}\n```\n{body}\n```"
        if used + len(block) > budget:
            chunks.append(f"### {rel}\n(به دلیل سقف Context خوانده نشد)")
            continue
        chunks.append(block)
        used += len(block)
    return "\n\n".join(chunks)


def allowed_files(task: dict[str, Any], spec: dict[str, Any]) -> list[str]:
    files = json.loads(task["files"] or "[]")
    return files or spec["writes"]


PATCH_BLOCK = re.compile(r"```(?:diff|patch)\s*\n(.*?)```", re.DOTALL)


def extract_patch(text: str) -> str:
    match = PATCH_BLOCK.search(text or "")
    return match.group(1).strip() if match else ""


def run_tests(kind: str, timeout: int = 420) -> dict[str, Any]:
    """تست واقعی؛ خروجی صادق: SKIPPED/FAIL/PASS با خروجی خام."""
    commands = {
        "node-check": ["node", "--check", str(ROOT / "assets/js/ai-fast-chat.js")],
        "ux-check": ["python3", str(ROOT / "scripts/ux.py"), "check"],
        "backend-tests": ["bash", "-lc",
                          "cd backend && DATABASE_URL=sqlite:////tmp/lala-agent.sqlite3 "
                          "python3 manage.py test apps --settings=config.settings.dev --verbosity=1"],
        "api-contract": ["node", "--test", str(ROOT / "scripts/test_api_client.mjs")],
    }
    cmd = commands.get(kind)
    if not cmd:
        return {"kind": kind, "status": "NOT TESTED", "detail": "دستور تست تعریف نشده"}
    started = time.time()
    try:
        proc = subprocess.run(cmd, cwd=str(ROOT), capture_output=True, text=True, timeout=timeout)
    except FileNotFoundError as exc:
        return {"kind": kind, "status": "BLOCKED", "detail": redact(str(exc))[:300]}
    except subprocess.TimeoutExpired:
        return {"kind": kind, "status": "FAIL", "detail": f"timeout پس از {timeout}s"}
    output = (proc.stdout + "\n" + proc.stderr).strip()
    tail = redact(output)[-1500:]
    status = "PASS" if proc.returncode == 0 else "FAIL"
    return {"kind": kind, "status": status, "exit_code": proc.returncode,
            "ms": int((time.time() - started) * 1000), "tail": tail}


class Agent:
    def __init__(self, key: str, task_id: str, run_dir: Path, mock: bool = False):
        self.key = key
        self.task_id = task_id
        self.config = load_config()
        self.spec = agent_spec(self.config, key)
        self.run_dir = run_dir
        self.mock = mock
        self.bus = Bus(str(run_dir / "bus.sqlite3"))
        self.workspace = Workspace(ROOT, run_dir, run_dir / "worktrees")
        self.artifacts_dir = run_dir / "artifacts"
        self.artifacts_dir.mkdir(parents=True, exist_ok=True)

    # ---------------------------------------------------------------- run
    def run(self) -> dict[str, Any]:
        task = self.bus.get_task(self.task_id)
        if not task:
            raise SystemExit(f"وظیفه یافت نشد: {self.task_id}")
        if task["agent"] != self.key:
            raise SystemExit(f"وظیفه {self.task_id} مال {task['agent']} است، نه {self.key}")

        self.bus.set_status(self.task_id, "running")
        self.bus.event(self.key, "agent_start", f"{self.task_id} — {task['title']}")

        inbox = self.bus.inbox(self.key, unread_only=True, limit=8)
        worktree = self.workspace.prepare(self.key, fresh=True)
        context_files = build_context(task, self.spec, self.config["defaults"]["context_budget_chars"])

        messages = self._prompt(task, inbox, context_files)
        mock_note = ""
        if self.mock:
            mock_note = "mock"
            result = {
                "text": self._mock_text(task),
                "provider": "mock", "model": "mock", "usage": {"total_tokens": 0},
                "attempts": 1, "elapsed_ms": 0, "finish_reason": "mock",
            }
        else:
            gateway = AIGateway(log_path=str(self.run_dir / "ai-usage.jsonl"))
            if not gateway.ready:
                self.bus.set_status(self.task_id, "blocked",
                                    notes="هیچ provider واقعی در محیط ست نشده است (*_API_KEY یا verifier)")
                self.bus.send(self.key, "architecture", "blocked",
                              "بدون کلید API کار متوقف شد؛ نیازمند تزریق امن متغیر محیطی.",
                              task_id=self.task_id, priority="high")
                self.workspace.cleanup(self.key)
                return {"task": self.task_id, "agent": self.key, "status": "BLOCKED",
                        "reason": "هیچ provider واقعی فعال نیست"}
            try:
                try:
                    selected_tools = json.loads(task.get("tools") or "[]")
                except (TypeError, json.JSONDecodeError):
                    selected_tools = []
                if not isinstance(selected_tools, list):
                    selected_tools = []
                completion = complete_with_tools(
                    gateway, self.key, messages, tool_ids=selected_tools, root=worktree,
                    temperature=float(self.spec.get("temperature", self.config["defaults"]["temperature"])),
                    max_tokens=int(task.get("max_tokens") or self.config["defaults"]["max_tokens"]),
                    timeout_s=float(self.spec.get("timeout_s", self.config["defaults"]["timeout_s"])),
                    max_retries=int(self.spec.get("max_retries", self.config["defaults"]["max_retries"])),
                    verifier_task=self._verifier_task(task, inbox) if not gateway.providers else None,
                    include_files=self._include_files(task),
                )
            except GatewayError as exc:
                self.bus.set_status(self.task_id, "blocked", notes=f"خطای مغز: {exc}")
                self.bus.send(self.key, "architecture", "blocked", f"مغز API شکست خورد: {exc}",
                              task_id=self.task_id, priority="high")
                self.workspace.cleanup(self.key)
                return {"task": self.task_id, "agent": self.key, "status": "BLOCKED", "reason": str(exc)}
            result = completion.as_dict()

        text = redact(str(result["text"]))
        artifact = self.artifacts_dir / f"{self.task_id}.{self.key}.md"
        artifact.write_text(
            f"# {self.task_id} — {self.spec['label']}\n\n"
            f"- provider: {result['provider']}\n- model: {result['model']}\n"
            f"- usage: {result['usage']}\n- attempts: {result['attempts']}\n"
            f"- elapsed_ms: {result['elapsed_ms']}\n- mock: {mock_note or 'no'}\n\n"
            f"## پاسخ\n\n{text}\n",
            encoding="utf-8",
        )
        self.bus.record_artifact(self.key, "response", rel(artifact), self.task_id,
                                 {"provider": result["provider"], "model": result["model"]})

        # پچ پیشنهادی: فقط اگر وظیفه apply دارد و مسیرها مجاز و بی‌تعارض‌اند
        patch_info = {"applied": False, "reason": "وظیفه در حالت پیشنهاد است"}
        patch = extract_patch(text)
        if patch and int(task["apply"]) == 1:
            patch_info = self._apply_patch(patch, task, worktree)
        elif patch:
            patch_path = self.artifacts_dir / f"{self.task_id}.{self.key}.patch"
            patch_path.write_text(patch, encoding="utf-8")
            self.bus.record_artifact(self.key, "patch-proposal", rel(patch_path), self.task_id)
            patch_info = {"applied": False, "reason": "فقط پیشنهاد ثبت شد (apply=0)"}

        tests = self._run_task_tests(task, worktree) if patch_info.get("applied") else []
        changes = self.workspace.changed_files(self.key)
        commit = ""
        if changes:
            commit = self.workspace.commit(self.key, f"{self.task_id}: {task['title']} ({self.key})")
            diff_path = self.artifacts_dir / f"{self.task_id}.{self.key}.diff"
            diff_path.write_text(self.workspace.diff(self.key), encoding="utf-8")
            self.bus.record_artifact(self.key, "commit", rel(diff_path), self.task_id,
                                     {"commit": commit, "files": changes})

        failed = [t for t in tests if t["status"] == "FAIL"]
        advisory = int(task["apply"]) == 0
        if failed:
            status = "failed"
        elif advisory:
            # وظیفهٔ طراحی/مرور: خروجی مشورتی است، فایلی اعمال نمی‌شود ولی باید بازبینی شود
            status = "review"
        else:
            status = "review" if changes else "blocked"
        notes = json.dumps({"patch": patch_info, "tests": tests, "files": changes,
                            "advisory": advisory}, ensure_ascii=False)[:2000]
        self.bus.set_status(self.task_id, status, notes=notes,
                            test_result="; ".join(f"{t['kind']}={t['status']}" for t in tests))
        test_summary = "; ".join("{}={}".format(t["kind"], t["status"]) for t in tests) or "—"
        self.bus.send(self.key, task["reviewer"] or "architecture", "review_request",
                      f"{self.task_id} آمادهٔ مرور است. فایل‌ها: {', '.join(changes) or '—'}. "
                      f"تست‌ها: {test_summary}",
                      task_id=self.task_id, priority=task["priority"])
        self.bus.mark_consumed([m["id"] for m in inbox])
        self.workspace.cleanup(self.key)

        return {"task": self.task_id, "agent": self.key, "status": status, "provider": result["provider"],
                "model": result["model"], "usage": result["usage"], "files": changes,
                "tests": tests, "artifact": rel(artifact), "commit": commit}

    # ------------------------------------------------------------- prompt
    def _prompt(self, task, inbox, context_files):
        constraints = (MA_ROOT / "shared" / "constraints.md").read_text(encoding="utf-8")
        inbox_text = "\n".join(
            f"- از {m['sender']} ({m['type']}, {m['priority']}): {m['body'][:600]}" for m in inbox
        ) or "(پیام تازه‌ای نیست)"
        acceptance = task["acceptance"] or "—"
        user = f"""# وظیفه {task['task_id']}
عنوان: {task['title']}
شرح: {task['description']}
فایل‌های هدف: {', '.join(json.loads(task['files'] or '[]')) or '(خودت از حوزهٔ مسئولیت انتخاب کن)'}
مسیرهای مجاز نوشتن: {', '.join(self.spec['writes'])}
معیار پذیرش: {acceptance}
درجهٔ اهمیت: {task['priority']}

# پیام‌های دریافتی
{inbox_text}

# Context فایل‌ها
{context_files}

# قالب پاسخ
## تحلیل
## تغییرات پیشنهادی
```diff
<unified diff دقیق با مسیرهای نسبی از ریشهٔ مخزن>
```
## ریسک‌ها
## بررسی‌نشده
"""
        return [
            {"role": "system", "content": f"{self.spec['system']}\n\n{constraints}"},
            {"role": "user", "content": user},
        ]

    def _include_files(self, task) -> list[str]:
        """فایل‌های قابل پیوست به اجرای Actions: واقعی، کوچک، حداکثر ۶ عدد.

        فایل‌های بزرگ (>40KB) پیوست نمی‌شوند تا ورودی workflow بی‌دلیل پر نشود؛
        Context محلی همان فایل را دارد، ولی مسیر Actions محدود است.
        """
        wanted = json.loads(task["files"] or "[]") or AREA_HINTS.get(self.spec.get("area_key", self.spec["key"]), [])
        picked: list[str] = []
        for rel_path in wanted:
            path = safe_repo_file(rel_path)
            if not path:
                continue
            try:
                if path.stat().st_size > 40_000:
                    continue
            except OSError:
                continue
            picked.append(rel_path)
            if len(picked) >= 6:
                break
        return picked

    def _verifier_task(self, task, inbox) -> str:
        """متن کوتاه و کامل برای مسیر GitHub Actions (سقف ورودی workflow: ~6KB)."""
        messages = "\n".join(f"- از {m['sender']} ({m['type']}): {m['body'][:300]}" for m in inbox)
        return f"""وظیفه {task['task_id']} — {self.spec['label']} LaLaMoz

عنوان: {task['title']}
شرح: {task['description']}
فایل‌های هدف (محتوایشان به این اجرا پیوست شده): {', '.join(json.loads(task['files'] or '[]')) or 'انتخاب خودت'}
مسیرهای مجاز نوشتن: {', '.join(self.spec['writes'])}
معیار پذیرش: {task['acceptance'] or '—'}
{"پیام‌های دریافتی:" + chr(10) + messages if messages else ""}

قیدهای سخت: بدون تغییر منطق تجاری/aop.state.v1؛ بدون وابستگی جدید در فرانت؛ صداقت در تست (اجرا نشده = NOT TESTED)؛ کلید هرگز چاپ نشود.
خروجی فارسی با بخش‌های: ## تحلیل / ## تغییرات پیشنهادی (diff یا «فقط طرح») / ## ریسک‌ها / ## بررسی‌نشده."""[:5800]

    # -------------------------------------------------------------- apply
    def _apply_patch(self, patch: str, task, worktree: Path) -> dict[str, Any]:
        body = patch if patch.endswith("\n") else patch + "\n"
        check = subprocess.run(["git", "apply", "--check", "-"], cwd=str(worktree), input=body,
                               capture_output=True, text=True)
        if check.returncode != 0:
            path = self.artifacts_dir / f"{self.task_id}.{self.key}.rejected.patch"
            path.write_text(patch, encoding="utf-8")
            return {"applied": False, "reason": "پچ اعمال نشد: " + redact(check.stderr)[:300]}
        applied = subprocess.run(["git", "apply", "-"], cwd=str(worktree), input=body,
                                 capture_output=True, text=True)
        if applied.returncode != 0:
            return {"applied": False, "reason": "git apply شکست خورد: " + redact(applied.stderr)[:300]}
        files = self.workspace.changed_files(self.key)
        violations = self.workspace.violations(files, allowed_files(task, self.spec))
        if violations:
            subprocess.run(["git", "checkout", "--", "."], cwd=str(worktree), capture_output=True)
            subprocess.run(["git", "clean", "-fd"], cwd=str(worktree), capture_output=True)
            return {"applied": False, "reason": "نقض محدوده: " + "; ".join(violations)}
        return {"applied": True, "files": files}

    def _run_task_tests(self, task, worktree: Path) -> list[dict[str, Any]]:
        kinds = []
        files = self.workspace.changed_files(self.key)
        if any(f.endswith((".js", ".mjs")) for f in files):
            kinds.append("node-check")
        if any(f.endswith((".css", ".html")) for f in files):
            kinds.append("ux-check")
        if any(f.startswith("backend/") for f in files):
            kinds.append("backend-tests")
        return [run_tests(kind) for kind in kinds]

    # --------------------------------------------------------------- mock
    def _mock_text(self, task) -> str:
        return ("## تحلیل\nاجرای mock — فقط برای تست زیرساخت.\n\n## تغییرات پیشنهادی\n```diff\n```\n\n"
                "## ریسک‌ها\n- مغز واقعی متصل نشده است.\n\n## بررسی‌نشده\n- همهٔ خروجی‌ها.\n")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="فرایند مستقل یک ایجنت LaLaMoz")
    parser.add_argument("--agent", required=True)
    parser.add_argument("--task", required=True)
    parser.add_argument("--run-dir", default=str(MA_ROOT / ".run"))
    parser.add_argument("--mock", action="store_true", help="فقط تست زیرساخت؛ در گزارش برچسب mock می‌خورد")
    args = parser.parse_args(argv)
    agent = Agent(args.agent, args.task, Path(args.run_dir), mock=args.mock)
    outcome = agent.run()
    print(json.dumps(outcome, ensure_ascii=False, indent=2))
    return 0 if outcome.get("status") in ("review", "completed") else 2


if __name__ == "__main__":
    raise SystemExit(main())
