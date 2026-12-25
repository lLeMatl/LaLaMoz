#!/usr/bin/env python3
"""Task Board، صندوق پیام و آرشیو آرتیفکت ایجنت‌ها (SQLite، stdlib فقط).

وضعیت‌های مجاز وظیفه: pending → assigned → running → (review) → completed
و مسیرهای شکست: blocked | failed.
هر وظیفه یک مسئول (agent) و یک بازبین (reviewer ≠ agent) دارد؛ ادغام فقط پس از
review و اجرای تست‌ها. هیچ تغییری روی کد بدون ثبت در همین دفتر انجام نمی‌شود.
"""
from __future__ import annotations

import json
import os
import sqlite3
import time
from contextlib import contextmanager
from typing import Any, Iterable

STATUSES = ("pending", "assigned", "running", "blocked", "review", "completed", "failed")
TERMINAL = ("completed", "failed")
PRIORITY_ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3}

SCHEMA = """
CREATE TABLE IF NOT EXISTS tasks (
    task_id      TEXT PRIMARY KEY,
    title        TEXT NOT NULL,
    description  TEXT NOT NULL DEFAULT '',
    phase        TEXT NOT NULL DEFAULT '',
    agent        TEXT NOT NULL,
    reviewer     TEXT NOT NULL DEFAULT '',
    priority     TEXT NOT NULL DEFAULT 'medium',
    status       TEXT NOT NULL DEFAULT 'pending',
    deps         TEXT NOT NULL DEFAULT '[]',
    files        TEXT NOT NULL DEFAULT '[]',
    acceptance   TEXT NOT NULL DEFAULT '',
    tools        TEXT NOT NULL DEFAULT '[]',
    apply        INTEGER NOT NULL DEFAULT 0,
    attempts     INTEGER NOT NULL DEFAULT 0,
    test_result  TEXT NOT NULL DEFAULT '',
    notes        TEXT NOT NULL DEFAULT '',
    created_at   INTEGER NOT NULL,
    started_at   INTEGER,
    finished_at  INTEGER
);
CREATE TABLE IF NOT EXISTS messages (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    ts        INTEGER NOT NULL,
    sender    TEXT NOT NULL,
    recipient TEXT NOT NULL,
    type      TEXT NOT NULL,
    task_id   TEXT NOT NULL DEFAULT '',
    body      TEXT NOT NULL,
    priority  TEXT NOT NULL DEFAULT 'normal',
    consumed  INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS artifacts (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    ts       INTEGER NOT NULL,
    agent    TEXT NOT NULL,
    task_id  TEXT NOT NULL DEFAULT '',
    kind     TEXT NOT NULL,
    path     TEXT NOT NULL,
    meta     TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS events (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    ts     INTEGER NOT NULL,
    agent  TEXT NOT NULL,
    kind   TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_msg_recipient ON messages(recipient, consumed);
"""


class Bus:
    def __init__(self, path: str):
        self.path = path
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        with self._conn() as conn:
            conn.executescript(SCHEMA)
            # Forward-compatible, additive migration for existing local Task Boards.
            columns = {row[1] for row in conn.execute("PRAGMA table_info(tasks)")}
            if "tools" not in columns:
                conn.execute("ALTER TABLE tasks ADD COLUMN tools TEXT NOT NULL DEFAULT '[]'")

    @contextmanager
    def _conn(self):
        conn = sqlite3.connect(self.path, timeout=30)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    # ------------------------------------------------------------ tasks
    def add_task(self, task: dict[str, Any]) -> str:
        now = int(time.time())
        with self._conn() as conn:
            conn.execute(
                """INSERT OR REPLACE INTO tasks
                   (task_id,title,description,phase,agent,reviewer,priority,status,deps,files,
                    acceptance,tools,apply,attempts,created_at)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)""",
                (task["task_id"], task.get("title", task["task_id"]), task.get("description", ""),
                 task.get("phase", ""), task["agent"], task.get("reviewer", ""),
                 task.get("priority", "medium"), task.get("status", "pending"),
                 json.dumps(task.get("deps", []), ensure_ascii=False),
                 json.dumps(task.get("files", []), ensure_ascii=False),
                 task.get("acceptance", ""),
                 json.dumps(task.get("tools", []), ensure_ascii=False),
                 1 if task.get("apply") else 0, now),
            )
        return task["task_id"]

    def get_task(self, task_id: str) -> dict[str, Any] | None:
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM tasks WHERE task_id=?", (task_id,)).fetchone()
        return dict(row) if row else None

    def tasks(self, status: str | None = None) -> list[dict[str, Any]]:
        query = "SELECT * FROM tasks"
        params: tuple = ()
        if status:
            query += " WHERE status=?"
            params = (status,)
        with self._conn() as conn:
            rows = conn.execute(query, params).fetchall()
        items = [dict(r) for r in rows]
        items.sort(key=lambda t: (PRIORITY_ORDER.get(t["priority"], 9), t["created_at"]))
        return items

    def set_status(self, task_id: str, status: str, **fields: Any) -> None:
        if status not in STATUSES:
            raise ValueError(f"وضعیت نامعتبر: {status}")
        now = int(time.time())
        sets = ["status=?"]
        params: list[Any] = [status]
        if status == "running":
            sets.append("started_at=COALESCE(started_at,?)")
            params.append(now)
        if status in TERMINAL:
            sets.append("finished_at=?")
            params.append(now)
        for name in ("notes", "test_result"):
            if name in fields:
                sets.append(f"{name}=?")
                params.append(str(fields[name]))
        params.append(task_id)
        with self._conn() as conn:
            conn.execute(f"UPDATE tasks SET {', '.join(sets)} WHERE task_id=?", params)

    def bump_attempt(self, task_id: str) -> int:
        with self._conn() as conn:
            conn.execute("UPDATE tasks SET attempts=attempts+1 WHERE task_id=?", (task_id,))
            row = conn.execute("SELECT attempts FROM tasks WHERE task_id=?", (task_id,)).fetchone()
        return int(row["attempts"]) if row else 0

    def ready_tasks(self, limit: int = 20) -> list[dict[str, Any]]:
        """وظایفی که همهٔ وابستگی‌هایشان completed است و هنوز شروع نشده‌اند."""
        done = {t["task_id"] for t in self.tasks() if t["status"] == "completed"}
        out = []
        for task in self.tasks():
            if task["status"] != "pending":
                continue
            deps = json.loads(task["deps"] or "[]")
            if all(dep in done for dep in deps):
                out.append(task)
            if len(out) >= limit:
                break
        return out

    def blocked_by_deps(self) -> list[dict[str, Any]]:
        done = {t["task_id"] for t in self.tasks() if t["status"] == "completed"}
        failed = {t["task_id"] for t in self.tasks() if t["status"] == "failed"}
        out = []
        for task in self.tasks():
            if task["status"] != "pending":
                continue
            deps = json.loads(task["deps"] or "[]")
            if any(dep in failed for dep in deps):
                out.append(task)
        return out

    # --------------------------------------------------------- messages
    def send(self, sender: str, recipient: str, type_: str, body: str,
             task_id: str = "", priority: str = "normal") -> int:
        with self._conn() as conn:
            cur = conn.execute(
                "INSERT INTO messages (ts,sender,recipient,type,task_id,body,priority) VALUES (?,?,?,?,?,?,?)",
                (int(time.time()), sender, recipient, type_, task_id, body, priority),
            )
            return int(cur.lastrowid)

    def inbox(self, agent: str, unread_only: bool = True, limit: int = 20) -> list[dict[str, Any]]:
        query = "SELECT * FROM messages WHERE recipient=?"
        if unread_only:
            query += " AND consumed=0"
        query += " ORDER BY id LIMIT ?"
        with self._conn() as conn:
            rows = conn.execute(query, (agent, limit)).fetchall()
        return [dict(r) for r in rows]

    def mark_consumed(self, ids: Iterable[int]) -> None:
        ids = list(ids)
        if not ids:
            return
        with self._conn() as conn:
            conn.executemany("UPDATE messages SET consumed=1 WHERE id=?", [(i,) for i in ids])

    def all_messages(self, limit: int = 200) -> list[dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute("SELECT * FROM messages ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        return [dict(r) for r in rows][::-1]

    # -------------------------------------------------------- artifacts
    def record_artifact(self, agent: str, kind: str, path: str, task_id: str = "",
                        meta: dict[str, Any] | None = None) -> None:
        with self._conn() as conn:
            conn.execute(
                "INSERT INTO artifacts (ts,agent,task_id,kind,path,meta) VALUES (?,?,?,?,?,?)",
                (int(time.time()), agent, task_id, kind, path, json.dumps(meta or {}, ensure_ascii=False)),
            )

    def artifacts(self, task_id: str | None = None) -> list[dict[str, Any]]:
        with self._conn() as conn:
            if task_id:
                rows = conn.execute("SELECT * FROM artifacts WHERE task_id=? ORDER BY id", (task_id,)).fetchall()
            else:
                rows = conn.execute("SELECT * FROM artifacts ORDER BY id").fetchall()
        return [dict(r) for r in rows]

    # ----------------------------------------------------------- events
    def event(self, agent: str, kind: str, detail: str = "") -> None:
        with self._conn() as conn:
            conn.execute("INSERT INTO events (ts,agent,kind,detail) VALUES (?,?,?,?)",
                         (int(time.time()), agent, kind, detail))

    def events(self, limit: int = 200) -> list[dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute("SELECT * FROM events ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        return [dict(r) for r in rows][::-1]

    # ----------------------------------------------------------- report
    def summary(self) -> dict[str, Any]:
        tasks = self.tasks()
        by_status: dict[str, int] = {s: 0 for s in STATUSES}
        by_agent: dict[str, dict[str, int]] = {}
        for task in tasks:
            by_status[task["status"]] = by_status.get(task["status"], 0) + 1
            bucket = by_agent.setdefault(task["agent"], {})
            bucket[task["status"]] = bucket.get(task["status"], 0) + 1
        return {"tasks_total": len(tasks), "by_status": by_status, "by_agent": by_agent,
                "messages": len(self.all_messages(limit=10000)),
                "artifacts": len(self.artifacts())}
