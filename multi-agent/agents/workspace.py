#!/usr/bin/env python3
"""Workspace جدا برای هر ایجنت (Git worktree + Branch) + قفل فایل.

چرا worktree:
* تغییرات هر ایجنت در یک برنچ مستقل `ma/<agent>` روی یک worktree جدا ثبت می‌شود،
  پس هیچ دو ایجنتی نمی‌توانند هم‌زمان یک فایل را خراب کنند.
* ادغام فقط از مسیر Orchestrator و بعد از review انجام می‌شود (cherry-pick روی
  برنچ نشست فعلی) — برنچ main هرگز لمس نمی‌شود.

قفل: `fcntl.flock` روی فایل قفل داخل run-dir؛ بین فرایندها کار می‌کند.
"""
from __future__ import annotations

import fcntl
import os
import shutil
import subprocess
from contextlib import contextmanager
from pathlib import Path

#: فایل‌هایی که هیچ ایجنتی اجازهٔ تغییرشان را ندارد (قید سخت پروژه)
PROTECTED_PATHS = (
    ".git/",
    ".github/workflows/",
    "deploy/",
    "index-25-1.html",
    "VID_",
    "18116371.txt",
)
PROTECTED_GLOBS = ("*.mp4", "package.json", "package-lock.json")
HEAVY_DIRS = (".git", "node_modules", "visual-shots", ".tmp-shots")


class WorkspaceError(RuntimeError):
    pass


def run(cmd: list[str], cwd: Path | str, check: bool = True, timeout: int = 300) -> subprocess.CompletedProcess:
    proc = subprocess.run(cmd, cwd=str(cwd), capture_output=True, text=True, timeout=timeout)
    if check and proc.returncode != 0:
        raise WorkspaceError(f"{' '.join(cmd)} در {cwd} شکست خورد: {proc.stderr.strip()[:500]}")
    return proc


def git_out(args: list[str], cwd: Path | str, check: bool = True) -> str:
    return run(["git", *args], cwd, check=check).stdout.strip()


class Workspace:
    def __init__(self, root: Path, run_dir: Path, base_dir: Path, branch_prefix: str = "ma/"):
        self.root = Path(root)
        self.run_dir = Path(run_dir)
        self.base_dir = Path(base_dir)  # e.g. multi-agent/.run/worktrees
        self.branch_prefix = branch_prefix
        self.file_lock = self.run_dir / "merge.lock"

    # ------------------------------------------------------------ session
    def session_branch(self) -> str:
        return git_out(["rev-parse", "--abbrev-ref", "HEAD"], self.root)

    def session_commit(self) -> str:
        return git_out(["rev-parse", "HEAD"], self.root)

    def ensure_clean_base(self) -> dict[str, str]:
        """برنچ و commit پایهٔ session را ثبت می‌کند (تغییرات کاربر دست‌نخورده می‌ماند)."""
        return {"branch": self.session_branch(), "commit": self.session_commit()}

    # ------------------------------------------------------------- agent
    def branch_name(self, agent: str) -> str:
        return f"{self.branch_prefix}{agent}"

    def path_for(self, agent: str) -> Path:
        return self.base_dir / agent

    def prepare(self, agent: str, fresh: bool = True) -> Path:
        """worktree ایجنت را روی HEAD فعلی session می‌سازد/بازسازی می‌کند."""
        self.base_dir.mkdir(parents=True, exist_ok=True)
        worktree = self.path_for(agent)
        branch = self.branch_name(agent)
        if worktree.exists():
            if not fresh:
                return worktree
            run(["git", "worktree", "remove", "--force", str(worktree)], self.root, check=False)
            shutil.rmtree(worktree, ignore_errors=True)
        run(["git", "worktree", "prune"], self.root, check=False)
        # برنچ قدیمی (اگر ماند) پاک شود تا کار قبلی مبنا نشود
        if git_out(["branch", "--list", branch], self.root, check=False):
            run(["git", "branch", "-D", branch], self.root, check=False)
        head = self.session_commit()
        run(["git", "worktree", "add", "-b", branch, str(worktree), head], self.root)
        return worktree

    def cleanup(self, agent: str) -> None:
        worktree = self.path_for(agent)
        if worktree.exists():
            run(["git", "worktree", "remove", "--force", str(worktree)], self.root, check=False)
        run(["git", "worktree", "prune"], self.root, check=False)

    # ---------------------------------------------------------- changes
    def changed_files(self, agent: str) -> list[str]:
        worktree = self.path_for(agent)
        if not worktree.exists():
            return []
        out = git_out(["status", "--porcelain", "-z"], worktree, check=False)
        files: list[str] = []
        parts = out.split("\0")
        index = 0
        while index < len(parts):
            entry = parts[index]
            index += 1
            if not entry:
                continue
            status, path = entry[:2], entry[3:]
            if status.startswith("R") and index < len(parts):
                index += 1  # مسیر مبدأ rename را رد کن
            files.append(path)
        return sorted({f for f in files if f})

    def diff(self, agent: str, max_chars: int = 60000) -> str:
        worktree = self.path_for(agent)
        if not worktree.exists():
            return ""
        run(["git", "add", "-A"], worktree, check=False)
        diff = git_out(["diff", "--cached", "--no-color"], worktree, check=False)
        return diff[:max_chars]

    def commit(self, agent: str, message: str) -> str:
        worktree = self.path_for(agent)
        run(["git", "add", "-A"], worktree, check=False)
        run(["git", "-c", "user.name=LaLaMoz Agent", "-c", "user.email=agent@lalamoz.invalid",
             "commit", "-m", message], worktree, check=False)
        return git_out(["rev-parse", "HEAD"], worktree, check=False)

    # ------------------------------------------------------------ guards
    @staticmethod
    def is_protected(path: str) -> str:
        """اگر مسیر ممنوع باشد دلیل را برمی‌گرداند، وگرنه رشتهٔ خالی."""
        normalized = path.strip()
        while normalized.startswith("./"):
            normalized = normalized[2:]
        for protected in PROTECTED_PATHS:
            if normalized == protected.rstrip("/") or normalized.startswith(protected):
                return f"مسیر محافظت‌شده: {protected}"
        for glob in PROTECTED_GLOBS:
            if Path(normalized).match(glob):
                return f"الگوی محافظت‌شده: {glob}"
        if normalized.startswith("multi-agent/"):
            return "کد خود سیستم multi-agent قابل تغییر توسط ایجنت نیست"
        if ".." in Path(normalized).parts:
            return "مسیر خارج از مخزن"
        return ""

    @classmethod
    def violations(cls, files: list[str], allowed_prefixes: list[str]) -> list[str]:
        problems = []
        for path in files:
            reason = cls.is_protected(path)
            if reason:
                problems.append(f"{path}: {reason}")
                continue
            if not any(path.startswith(prefix) for prefix in allowed_prefixes):
                problems.append(f"{path}: خارج از محدودهٔ مجاز ({', '.join(allowed_prefixes)})")
        return problems

    # ------------------------------------------------------------ merging
    @contextmanager
    def merge_lock(self):
        self.run_dir.mkdir(parents=True, exist_ok=True)
        with open(self.file_lock, "w") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(handle, fcntl.LOCK_UN)

    def merge_commit(self, commit: str, task_id: str, agent: str) -> str:
        """cherry-pick یک commit ایجنت روی برنچ session (بدون ادغام مستقیم)."""
        with self.merge_lock():
            run(["git", "cherry-pick", "--no-commit", commit], self.root, check=True)
            run(["git", "-c", "user.name=LaLaMoz Orchestrator", "-c", "user.email=orchestrator@lalamoz.invalid",
                 "commit", "-m", f"{task_id}: ادغام تغییرات {agent}"], self.root, check=True)
            return self.session_commit()


def tree_snapshot(root: Path, max_files: int = 4000) -> dict[str, float]:
    """نگاشت مسیر→mtime برای تشخیص تغییرات خارجی (بدون خواندن محتوا)."""
    snapshot: dict[str, float] = {}
    root = Path(root)
    for base, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in HEAVY_DIRS]
        for name in files:
            path = Path(base) / name
            rel = str(path.relative_to(root))
            try:
                snapshot[rel] = path.stat().st_mtime
            except OSError:
                continue
            if len(snapshot) >= max_files:
                return snapshot
    return snapshot
