#!/usr/bin/env python3
"""Loopback-only persistent prompt queue for the local agent team.

The daemon is deliberately not internet-facing. Prompts are queued in a local
SQLite database with restrictive file permissions; patch application is opt-in
per submitted task and still passes the agent test/review gates.
"""
from __future__ import annotations

import hmac
import ipaddress
import json
import os
import secrets
import sqlite3
import subprocess
import sys
import threading
import time
import uuid
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from ai_gateway.gateway import AIGateway, redact
from orchestrator.autoteam import sanitize_prompt

MA_ROOT = Path(__file__).resolve().parents[1]
ROOT = MA_ROOT.parent.parent
CLI = MA_ROOT / "scripts" / "cli.py"
DATA_DIR = Path(os.environ.get("MA_DATA_DIR") or (Path.home() / ".local" / "share" / "lalamoz-agent")).expanduser()
CONFIG_DIR = Path(os.environ.get("MA_CONFIG_DIR") or (Path.home() / ".config" / "lalamoz-agent")).expanduser()
DB_PATH = DATA_DIR / "queue.sqlite3"
TOKEN_PATH = CONFIG_DIR / "daemon.token"
MAX_BODY = 16_384
MAX_OUTPUT = 24_000

SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  prompt TEXT NOT NULL,
  apply_changes INTEGER NOT NULL DEFAULT 0,
  max_agents INTEGER NOT NULL DEFAULT 4,
  attempts INTEGER NOT NULL DEFAULT 0,
  exit_code INTEGER,
  output TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, created_at);
"""


def _secure_dir(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        path.chmod(0o700)
    except OSError:
        pass


def get_token() -> str:
    env_token = (os.environ.get("MA_DAEMON_TOKEN") or "").strip()
    if env_token:
        if len(env_token) < 24:
            raise RuntimeError("MA_DAEMON_TOKEN باید حداقل 24 نویسه باشد")
        return env_token
    _secure_dir(CONFIG_DIR)
    if TOKEN_PATH.is_file():
        value = TOKEN_PATH.read_text(encoding="utf-8").strip()
        if len(value) >= 24:
            try:
                TOKEN_PATH.chmod(0o600)
            except OSError:
                pass
            return value
    value = secrets.token_urlsafe(36)
    fd = os.open(TOKEN_PATH, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write(value + "\n")
    return value


@contextmanager
def _connect():
    _secure_dir(DATA_DIR)
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.executescript(SCHEMA)
        try:
            DB_PATH.chmod(0o600)
        except OSError:
            pass
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _redact_output(text: str) -> str:
    # Constructing the gateway registers configured provider keys in-process so
    # subprocess output can never persist a reflected provider credential.
    try:
        AIGateway()
    except Exception:  # noqa: BLE001
        pass
    return redact(text)[-MAX_OUTPUT:]


def _claim() -> dict | None:
    now = int(time.time())
    with _connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT * FROM jobs WHERE status='queued' ORDER BY created_at LIMIT 1").fetchone()
        if not row:
            conn.commit()
            return None
        conn.execute("UPDATE jobs SET status='running', updated_at=?, attempts=attempts+1 WHERE id=?", (now, row["id"]))
        job = dict(row)
        job["attempts"] = int(job.get("attempts") or 0) + 1
        conn.commit()
        return job


def _update(job_id: str, status: str, *, output: str = "", exit_code: int | None = None) -> None:
    with _connect() as conn:
        conn.execute("UPDATE jobs SET status=?, updated_at=?, output=?, exit_code=? WHERE id=?",
                     (status, int(time.time()), _redact_output(output), exit_code, job_id))


def _worker(run_dir: Path, stop: threading.Event) -> None:
    # A service restart requeues interrupted jobs at most once; never loops forever.
    with _connect() as conn:
        conn.execute("UPDATE jobs SET status=CASE WHEN attempts < 2 THEN 'queued' ELSE 'interrupted' END, updated_at=? WHERE status='running'",
                     (int(time.time()),))
    while not stop.is_set():
        job = _claim()
        if not job:
            stop.wait(1.0)
            continue
        command = [sys.executable, str(CLI), "assist", "--task", job["prompt"],
                   "--run-dir", str(run_dir), "--max-agents", str(job["max_agents"]),
                   "--time-budget", "3600", "--max-rolls", "2"]
        if job["apply_changes"]:
            command.append("--apply")
        env = dict(os.environ)
        env["MA_RUN_DIR"] = str(run_dir)
        env["PYTHONUNBUFFERED"] = "1"
        try:
            proc = subprocess.run(command, cwd=str(ROOT), env=env, capture_output=True,
                                  text=True, timeout=3900, check=False)
            output = _redact_output((proc.stdout or "") + "\n" + (proc.stderr or ""))
            _update(job["id"], "completed" if proc.returncode == 0 else "failed",
                    output=output, exit_code=proc.returncode)
        except subprocess.TimeoutExpired as exc:
            output = (exc.stdout or "") + "\njob timeout after 3900s"
            _update(job["id"], "failed", output=output, exit_code=124)
        except OSError as exc:
            _update(job["id"], "failed", output=f"agent process could not start: {exc}", exit_code=127)


def _loopback(host: str) -> bool:
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return host.lower() == "localhost"


def serve(host: str = "127.0.0.1", port: int = 8765, run_dir: Path | None = None) -> int:
    if host.lower() not in ("127.0.0.1", "localhost"):
        raise SystemExit("امنیت: daemon فقط روی 127.0.0.1/localhost گوش می‌دهد؛ bind عمومی ممنوع است.")
    token = get_token()
    selected_run_dir = (run_dir or (MA_ROOT / ".run")).expanduser().resolve()
    selected_run_dir.mkdir(parents=True, exist_ok=True)
    stop = threading.Event()
    worker = threading.Thread(target=_worker, args=(selected_run_dir, stop), daemon=True, name="lalamoz-agent-worker")
    worker.start()

    class Handler(BaseHTTPRequestHandler):
        server_version = "LaLaMozAgentd/1.0"

        def log_message(self, _format, *_args):
            # Do not put prompts, authorization headers, or tokens into stdout logs.
            pass

        def _auth(self) -> bool:
            host_header = (self.headers.get("Host") or "").split(":", 1)[0].strip("[]")
            if not _loopback(host_header):
                self._send(403, {"error": "loopback host required"})
                return False
            header = self.headers.get("Authorization", "")
            supplied = header[7:].strip() if header.lower().startswith("bearer ") else ""
            if not supplied or not hmac.compare_digest(supplied, token):
                self._send(401, {"error": "unauthorized"})
                return False
            origin = self.headers.get("Origin")
            if origin:
                origin_host = urlparse(origin).hostname or ""
                if not _loopback(origin_host):
                    self._send(403, {"error": "non-loopback origin refused"})
                    return False
            return True

        def _send(self, status: int, value: dict) -> None:
            body = json.dumps(value, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):  # noqa: N802
            if not self._auth():
                return
            if self.path == "/health":
                self._send(200, {"ok": True, "service": "LaLaMoz local agent daemon"})
                return
            if self.path == "/v1/tasks":
                with _connect() as conn:
                    rows = conn.execute("SELECT id,created_at,updated_at,status,apply_changes,max_agents,attempts,exit_code FROM jobs ORDER BY created_at DESC LIMIT 50").fetchall()
                self._send(200, {"tasks": [dict(row) for row in rows]})
                return
            job_id = self.path.removeprefix("/v1/tasks/")
            if not re_full_id(job_id):
                self._send(404, {"error": "not found"})
                return
            with _connect() as conn:
                row = conn.execute("SELECT id,created_at,updated_at,status,apply_changes,max_agents,attempts,exit_code,output FROM jobs WHERE id=?", (job_id,)).fetchone()
            if not row:
                self._send(404, {"error": "not found"})
                return
            self._send(200, dict(row))

        def do_POST(self):  # noqa: N802
            if not self._auth():
                return
            if self.path != "/v1/tasks":
                self._send(404, {"error": "not found"})
                return
            try:
                length = int(self.headers.get("Content-Length") or "0")
            except ValueError:
                self._send(400, {"error": "invalid content-length"})
                return
            if length < 2 or length > MAX_BODY or self.headers.get_content_type() != "application/json":
                self._send(413 if length > MAX_BODY else 415, {"error": "JSON body must be 2..16384 bytes"})
                return
            try:
                payload = json.loads(self.rfile.read(length))
            except (json.JSONDecodeError, UnicodeDecodeError):
                self._send(400, {"error": "invalid JSON"})
                return
            prompt = payload.get("task") if isinstance(payload, dict) else None
            if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 12_000:
                self._send(400, {"error": "task must contain 1..12000 characters"})
                return
            apply_changes = payload.get("apply", False)
            if not isinstance(apply_changes, bool):
                self._send(400, {"error": "apply must be boolean"})
                return
            try:
                max_agents = max(1, min(4, int(payload.get("max_agents", 4))))
            except (TypeError, ValueError):
                self._send(400, {"error": "max_agents must be an integer"})
                return
            # Sanitize before the persistent queue; the same sanitized text will
            # be forwarded to the CLI and used for plans/reports.
            safe_prompt = sanitize_prompt(prompt.strip())
            if not safe_prompt.strip():
                self._send(400, {"error": "task contains no usable text after secret redaction"})
                return
            job_id = uuid.uuid4().hex
            now = int(time.time())
            with _connect() as conn:
                conn.execute("INSERT INTO jobs(id,created_at,updated_at,status,prompt,apply_changes,max_agents) VALUES(?,?,?,?,?,?,?)",
                             (job_id, now, now, "queued", safe_prompt, int(apply_changes), max_agents))
            self._send(202, {"id": job_id, "status": "queued", "apply": apply_changes,
                             "note": "Changes are disabled unless apply=true was explicitly submitted."})

        def do_OPTIONS(self):  # noqa: N802
            self._send(405, {"error": "CORS is disabled; use an authenticated local client"})

    server = ThreadingHTTPServer((host, port), Handler)
    server.daemon_threads = True
    print(f"LaLaMoz local agent daemon listening at http://{host}:{server.server_port}; token file: {TOKEN_PATH} (value hidden)", flush=True)
    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        stop.set()
        server.shutdown()
        server.server_close()
        worker.join(timeout=5)
    return 0


def re_full_id(value: str) -> bool:
    return len(value) == 32 and all(char in "0123456789abcdef" for char in value)
