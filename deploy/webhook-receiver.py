#!/usr/bin/env python3
"""GitHub webhook receiver for AOP self-deploy.

Listens on AOP_WEBHOOK_LISTEN (default 127.0.0.1:8766). On a valid, HMAC-verified
`push` event for the watched branch it touches the deploy request file that the
systemd path unit watches. The actual deploy is performed by pull-latest.sh as root.

Security model:
  * Secret is read from AOP_WEBHOOK_SECRET or $BASE/shared/webhook-secret (mode 600).
    If the secret file is missing it is auto-generated once so a zero-config
    bootstrap works; paste that value into the GitHub webhook "Secret" field.
  * Only POST / is accepted; everything else is 405/404.
  * The raw body is verified against X-Hub-Signature-256 before any side effect.
  * The receiver runs as the unprivileged `aop` user and only writes the request file.
"""
import hashlib
import hmac
import json
import os
import secrets
import sys
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE = Path(os.environ.get("AOP_BASE", "/opt/aop"))
LISTEN = os.environ.get("AOP_WEBHOOK_LISTEN", "127.0.0.1:8766")
BRANCH = os.environ.get("AOP_DEPLOY_BRANCH", "main")
REQ_FILE = BASE / "shared" / "requests" / "update.request"
SECRET_FILE = BASE / "shared" / "webhook-secret"
LOG_FILE = BASE / "shared" / "requests" / "webhook.log"
MAX_BODY = 1024 * 1024
MIN_SECRET_BYTES = 32


def _now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def log(msg):
    line = f"{_now()} {msg}\n"
    try:
        LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        with open(LOG_FILE, "a") as fh:
            fh.write(line)
    except Exception:
        pass
    sys.stderr.write(line)


def get_secret():
    """Return a strong webhook secret without ever exposing it in a log.

    The setup script normally provisions this file.  If it is absent, create it
    atomically with mode 0600 when the directory is writable; if provisioning
    is not possible, fail closed instead of running HMAC with an empty or
    unknown key.
    """
    env_value = (os.environ.get("AOP_WEBHOOK_SECRET") or "").strip()
    if env_value:
        value = env_value.encode()
        if len(value) < MIN_SECRET_BYTES:
            raise RuntimeError("AOP_WEBHOOK_SECRET is too short")
        return value
    if SECRET_FILE.exists():
        if SECRET_FILE.is_symlink() or not SECRET_FILE.is_file():
            raise RuntimeError("webhook secret path is not a regular file")
        value = SECRET_FILE.read_bytes().strip()
        if len(value) < MIN_SECRET_BYTES:
            raise RuntimeError("webhook secret file is too short")
        os.chmod(SECRET_FILE, 0o600)
        return value

    # Auto-generation is useful for a fresh local installation, but the value
    # must never be printed.  The administrator retrieves it from this file via
    # an approved secret-management channel.
    value = secrets.token_hex(32).encode()
    try:
        SECRET_FILE.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(SECRET_FILE, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as handle:
            handle.write(value + b"\n")
        os.chmod(SECRET_FILE, 0o600)
    except Exception as exc:
        raise RuntimeError("webhook secret could not be provisioned") from exc
    log("webhook secret auto-generated; value intentionally hidden (retrieve it from the mode-0600 file)")
    return value


def trigger():
    try:
        REQ_FILE.parent.mkdir(parents=True, exist_ok=True)
        REQ_FILE.touch()
        os.chmod(REQ_FILE, 0o644)
        return True
    except Exception as e:
        log(f"trigger failed: {e}")
        return False


class Handler(BaseHTTPRequestHandler):
    server_version = "AOPDeployWebhook/1.0"

    def _send(self, code, body=""):
        self.send_response(code)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body:
            self.wfile.write(body.encode())

    def log_message(self, *args):
        pass  # we use our own logger

    def do_GET(self):
        self._send(405, "Method Not Allowed")

    def do_POST(self):
        try:
            secret = get_secret()
        except (OSError, RuntimeError) as exc:
            log(f"webhook configuration rejected: {exc}")
            self._send(503, "webhook not configured")
            return
        try:
            length = int(self.headers.get("Content-Length", 0) or 0)
        except ValueError:
            length = 0
        if length < 0 or length > MAX_BODY:
            log("reject: invalid or excessive request size")
            self._send(413, "request too large")
            return
        body = self.rfile.read(length) if length else b""
        sig = self.headers.get("X-Hub-Signature-256", "")
        if not sig.startswith("sha256="):
            log("reject: missing/invalid signature")
            self._send(403, "forbidden")
            return
        expected = hmac.new(secret, body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig[7:], expected):
            log("reject: bad signature")
            self._send(403, "forbidden")
            return
        event = self.headers.get("X-GitHub-Event", "")
        if event != "push":
            self._send(200, "ignored (not a push)")
            return
        try:
            payload = json.loads(body or b"{}")
        except Exception:
            self._send(400, "bad json")
            return
        ref = payload.get("ref", "")
        if ref != f"refs/heads/{BRANCH}":
            self._send(200, f"ignored (ref {ref})")
            return
        if trigger():
            log(f"deploy triggered by push to {ref}")
            self._send(200, "ok")
        else:
            self._send(500, "trigger failed")


def main():
    host, _, port = LISTEN.partition(":")
    port = int(port or 8766)
    httpd = ThreadingHTTPServer((host or "127.0.0.1", port), Handler)
    log(f"listening on {host or '127.0.0.1'}:{port} (branch={BRANCH})")
    httpd.serve_forever()


if __name__ == "__main__":
    main()
