#!/usr/bin/env python3
"""تست‌های scripts/agents — فقط stdlib؛ در برابر یک mock upstream محلی.

  python3 scripts/agents/test_agents.py -v

پوشش: رفت‌وبرگشت واقعی HTTP روی localhost، ماسک‌کلید در خطا، تلاش مجدد
روی 429، شکل نقش‌ها، بارگذاری dotenv، و CLI (run/roles/dry-run/stdin/exit 3).
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import client as client_mod  # noqa: E402
import roles as roles_mod    # noqa: E402

TEST_KEY = "test-key-never-print-me"


class MockUpstream(BaseHTTPRequestHandler):
    """زیرمجموعهٔ OpenAI-compatible: GET /models + POST /chat/completions."""

    server_version = "MockUpstream/1.0"
    hits_429 = 0  # شمارندهٔ سراسری برای تست retry

    def log_message(self, *_args):  # ساکت
        pass

    def _json(self, code: int, obj: dict) -> None:
        raw = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):  # noqa: N802
        if self.path.rstrip("/").endswith("/models"):
            self._json(200, {"data": [{"id": "gpt-6-luna"}, {"id": "alt-model"}]})
        else:
            self._json(404, {"error": {"message": "not found"}})

    def do_POST(self):  # noqa: N802
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length).decode("utf-8", "replace")
        auth = self.headers.get("Authorization") or ""
        try:
            payload = json.loads(raw or "{}")
        except json.JSONDecodeError:
            return self._json(400, {"error": {"message": "bad json"}})

        if auth != f"Bearer {TEST_KEY}":
            # بدنه عمداً کلید دریافتی را منعکس می‌کند تا ماسک‌شدن اثبات شود.
            return self._json(401, {"error": {"message": f"bad credential: {auth}"}})

        user = ""
        for message in payload.get("messages", []):
            if message.get("role") == "user":
                user = message.get("content") or ""

        if "FORCE_429" in user:
            MockUpstream.hits_429 += 1
            if MockUpstream.hits_429 < 2:
                return self._json(429, {"error": {"message": "slow down"}})

        if not self.path.rstrip("/").endswith("/chat/completions"):
            return self._json(404, {"error": {"message": "not found"}})

        self._json(200, {
            "id": "mock-1",
            "object": "chat.completion",
            "model": payload.get("model"),
            "choices": [{
                "index": 0,
                "message": {"role": "assistant",
                            "content": "MOCK-OK " + user[:40]},
                "finish_reason": "stop",
            }],
        })


class AgentsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), MockUpstream)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.port}/v1"

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    # ------------------------------------------------------------------
    def make_client(self, key: str = TEST_KEY, retries: int = 2):
        return client_mod.ChatClient(
            base_url=self.base, api_key=key, model="gpt-6-luna",
            timeout=10.0, retries=retries,
        )

    def _cli(self, *args, key: str | None = TEST_KEY, stdin: str | None = None):
        env = os.environ.copy()
        env.pop("CROWLLM_API_KEY", None)
        env.pop("AGENT_API_BASE", None)
        env.pop("AGENT_MODEL", None)
        env["AGENT_API_BASE"] = self.base  # به mock محلی وصل شود، نه crowllm.com
        env["AGENT_NO_ENV_FILES"] = "1"  # ایزوله از هر .env واقعی ریپو
        if key is None:
            env.pop("AGENT_API_KEY", None)
        else:
            env["AGENT_API_KEY"] = key
        return subprocess.run(
            [sys.executable, str(HERE / "run.py"), *args],
            input=stdin,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=60,
            env=env,
            cwd=str(HERE.parents[1]),
        )

    def test_insecure_base_rejected(self):
        with self.assertRaises(client_mod.AgentError) as ctx:
            client_mod.resolve_base("http://evil.example.com/v1")
        self.assertEqual(ctx.exception.exit_code, 3)
        # httpِ loopback برای تست محلی همچنان مجاز است
        ok = client_mod.resolve_base(f"http://127.0.0.1:{self.port}/v1")
        self.assertIn("127.0.0.1", ok)

    def test_include_containment(self):
        import run as run_mod

        # داخل مخزن: مجاز
        inside = HERE.parents[1] / "AGENTS.md"
        self.assertIn("LaLaMoz", run_mod.read_includes([str(inside)]))
        # خارج از مخزن: رد می‌شود
        with tempfile.TemporaryDirectory() as td:
            outside = Path(td) / "outside.txt"
            outside.write_text("x", encoding="utf-8")
            with self.assertRaises(client_mod.AgentError) as ctx:
                run_mod.read_includes([str(outside)])
            self.assertEqual(ctx.exception.exit_code, 2)

    def test_include_rejected_when_cwd_outside_repo(self):
        """cwd خارج از مخزن نباید پنجرهٔ include را باز کند (یافتهٔ P2 security)."""
        import run as run_mod

        with tempfile.TemporaryDirectory() as td:
            td_path = Path(td).resolve()
            file_in_td = td_path / "note.txt"
            file_in_td.write_text("x", encoding="utf-8")
            old_cwd = Path.cwd()
            try:
                os.chdir(td_path)
                with self.assertRaises(client_mod.AgentError) as ctx:
                    run_mod.read_includes([str(file_in_td)])
                self.assertEqual(ctx.exception.exit_code, 2)
            finally:
                os.chdir(old_cwd)

    def test_crowllm_request_uses_configured_model_and_auth(self):
        client = client_mod.ChatClient(api_key=TEST_KEY)
        req = client._build_request("/chat/completions", {"model": client.model, "messages": []})
        self.assertEqual(req.full_url, "https://crowllm.com/v1/chat/completions")
        self.assertEqual(req.get_header("Authorization"), f"Bearer {TEST_KEY}")
        self.assertEqual(client.model, "nemotron-3-ultra-550b-a55b-uncensored:free")

    def test_base_userinfo_and_unknown_host_rejected(self):
        with self.assertRaises(client_mod.AgentError):
            client_mod.resolve_base("https://user:pass@crowllm.com/v1")
        with self.assertRaises(client_mod.AgentError):
            client_mod.resolve_base("https://evil.example.com/v1")
        # زیردامنه‌ها trusted نیستند (فقط میزبان‌های دقیق)
        with self.assertRaises(client_mod.AgentError):
            client_mod.resolve_base("https://api.crowllm.com/v1")
        # opt-in برای مقصد سفارشیِ https
        os.environ["AGENT_ALLOW_CUSTOM_BASE"] = "1"
        try:
            self.assertIn(
                "evil.example.com",
                client_mod.resolve_base("https://evil.example.com/v1"),
            )
        finally:
            os.environ.pop("AGENT_ALLOW_CUSTOM_BASE", None)
        # CrowLLM (پیش‌فرض) بدون opt-in مجاز است؛ Ahura و Coarena دیگر مقصد مجاز نیستند.
        self.assertEqual(client_mod.resolve_base(), "https://crowllm.com/v1")
        self.assertEqual(client_mod.resolve_model(), "nemotron-3-ultra-550b-a55b-uncensored:free")
        with self.assertRaises(client_mod.AgentError):
            client_mod.resolve_base("https://coarena.ai/api/v1")
        with self.assertRaises(client_mod.AgentError):
            client_mod.resolve_base("https://ahura.site/v1")

    def test_include_blocklist_and_env_example_allowed(self):
        import run as run_mod

        # .env واقعی داخل مخزن: رد می‌شود
        fake_env = HERE / ".env"
        fake_env.write_text("DUMMY=1\n", encoding="utf-8")
        try:
            with self.assertRaises(client_mod.AgentError) as ctx:
                run_mod.read_includes([str(fake_env)])
            self.assertEqual(ctx.exception.exit_code, 2)
        finally:
            fake_env.unlink(missing_ok=True)
        # قالب ردیابی‌شدهٔ .env.example مجاز است
        example = HERE.parents[1] / "backend" / ".env.example"
        if example.is_file():
            self.assertTrue(run_mod.read_includes([str(example)]).strip())

    # ------------------------------------------------------------------
    def test_roundtrip(self):
        out = self.make_client().chat("sys", "hello-task")
        self.assertIn("MOCK-OK", out)

    def test_http_401_masks_key(self):
        bad_key = "wrong-key-ABCDEF-SECRET"
        with self.assertRaises(client_mod.AgentError) as ctx:
            self.make_client(key=bad_key).chat("sys", "x")
        message = str(ctx.exception)
        self.assertNotIn(bad_key, message)
        self.assertIn("***", message)

    def test_429_retries_then_succeeds(self):
        MockUpstream.hits_429 = 0
        out = self.make_client().chat("sys", "FORCE_429 please")
        self.assertIn("MOCK-OK", out)
        self.assertGreaterEqual(MockUpstream.hits_429, 2)

    def test_missing_key_exit_3(self):
        client = client_mod.ChatClient(base_url=self.base, api_key="", model="m")
        with self.assertRaises(client_mod.AgentError) as ctx:
            client.chat("s", "u")
        self.assertEqual(ctx.exception.exit_code, 3)

    def test_roles_shape(self):
        self.assertEqual(
            set(roles_mod.ROLES),
            {"planner", "builder", "reviewer", "qa", "tester",
             "security", "architect", "researcher", "docs",
             "visual-auditor", "a11y", "sync-auditor", "api-contract",
             "projection-integrity", "release-readiness",
             "perf-auditor", "i18n-auditor", "data-auditor",
             "cost-auditor", "observability", "dependency-auditor"},
        )
        for name, role in roles_mod.ROLES.items():
            self.assertTrue(role.get("label"), name)
            self.assertTrue(role.get("desc"), name)
            system = role.get("system", "")
            self.assertIn("LaLaMoz", system, name)
            self.assertIn("قوانین سخت", system, name)

    def test_workflow_role_options_match_roles(self):
        """گزینه‌های dev-agents.yml باید دقیقاً همان نقش‌های roles.py باشند."""
        workflow = HERE.parents[1] / ".github" / "workflows" / "dev-agents.yml"
        if not workflow.is_file():
            self.skipTest("dev-agents.yml present only after workflow lands")
        text = workflow.read_text(encoding="utf-8")
        match = re.search(r"options:\n((?:[ \t]+- [\w-]+\n)+)", text)
        self.assertTrue(match, "options block not found in dev-agents.yml")
        options = {
            line.strip().lstrip("- ").strip()
            for line in match.group(1).splitlines()
            if line.strip()
        }
        self.assertEqual(options, set(roles_mod.ROLES))

    def test_crowllm_key_priority_and_retired_env_ignored(self):
        os.environ["AI_BASE_URL"] = "https://ahura.site/v1"
        os.environ["AI_MODEL"] = "puta"
        os.environ["AI_API_KEY"] = "retired-ahura-secret"
        os.environ["COARENA_API_KEY"] = "retired-coarena-secret"
        os.environ["CROWLLM_API_KEY"] = "crowllm-secret"
        try:
            self.assertEqual(client_mod.resolve_base(), "https://crowllm.com/v1")
            self.assertEqual(client_mod.resolve_model(), "nemotron-3-ultra-550b-a55b-uncensored:free")
            key, source = client_mod.resolve_key()
            self.assertEqual(key, "crowllm-secret")
            self.assertEqual(source, "CROWLLM_API_KEY")
        finally:
            for name in ("AI_BASE_URL", "AI_MODEL", "AI_API_KEY", "COARENA_API_KEY", "CROWLLM_API_KEY"):
                os.environ.pop(name, None)

    def test_workflow_uses_ai_env_file_and_no_retired_names(self):
        workflow = HERE.parents[1] / ".github" / "workflows" / "dev-agents.yml"
        text = workflow.read_text(encoding="utf-8")
        self.assertIn("AI_ENV_FILE", text)
        self.assertIn("deploy/ci/ai_env_filter.py", text)
        self.assertNotRegex(text, r"ahura\.site|coarena\.ai|puta|secrets\.AI_API_KEY|COARENA_API_KEY|AI_UPSTREAM")

    def test_env_loader_parses_and_preserves(self):
        with tempfile.TemporaryDirectory() as td:
            env_file = Path(td) / ".env"
            env_file.write_text(
                '# k\nPRESET_VAR="from-file"\nNEW_VAR=hello\nexport EXP_VAR=v2\n',
                encoding="utf-8",
            )
            os.environ["PRESET_VAR"] = "from-shell"
            try:
                client_mod._parse_env_file(env_file)
                self.assertEqual(os.environ["PRESET_VAR"], "from-shell")
                self.assertEqual(os.environ.get("NEW_VAR"), "hello")
                self.assertEqual(os.environ.get("EXP_VAR"), "v2")
            finally:
                os.environ.pop("PRESET_VAR", None)
                os.environ.pop("NEW_VAR", None)
                os.environ.pop("EXP_VAR", None)

    # ------------------------------------------------------------------
    def test_cli_run(self):
        proc = self._cli("run", "--role", "reviewer", "--task", "check this diff")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("MOCK-OK", proc.stdout)
        self.assertNotIn(TEST_KEY, proc.stdout + proc.stderr)

    def test_cli_roles(self):
        proc = self._cli("roles")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        for name in ("planner", "builder", "reviewer", "qa", "tester",
                     "security", "architect", "researcher", "docs",
                     "visual-auditor", "a11y", "sync-auditor", "api-contract",
                     "projection-integrity", "release-readiness",
                     "perf-auditor", "i18n-auditor", "data-auditor",
                     "cost-auditor", "observability", "dependency-auditor"):
            self.assertIn(name, proc.stdout)

    def test_cli_dry_run_masks_key(self):
        proc = self._cli("run", "--role", "planner", "--task", "t", "--dry-run")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("chat/completions", proc.stdout)
        self.assertNotIn(TEST_KEY, proc.stdout + proc.stderr)

    def test_cli_stdin(self):
        proc = self._cli("run", "--role", "qa", "--stdin",
                         stdin="ux.py check → exit 0\n")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("MOCK-OK", proc.stdout)

    def test_cli_missing_key_exit_3(self):
        proc = self._cli("run", "--role", "planner", "--task", "t", key=None)
        self.assertEqual(proc.returncode, 3, proc.stderr)
        self.assertIn("کلید", proc.stderr)

    def test_cli_mock_and_json(self):
        proc = self._cli("run", "--role", "docs", "--task", "t", "--mock", "--json")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        data = json.loads(proc.stdout)
        self.assertTrue(data["mock"])
        self.assertIn("MOCK", data["answer"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
