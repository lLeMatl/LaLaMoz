#!/usr/bin/env python3
"""Offline contracts for the local agent tools, auto-team and persistent queue."""
from __future__ import annotations

import json
import os
import tempfile
import unittest
import socket
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

import sys
MA_ROOT = Path(__file__).resolve().parents[1]
ROOT = MA_ROOT.parent
sys.path.insert(0, str(MA_ROOT))
sys.path.insert(0, str(ROOT / "scripts" / "agents"))

from agents.agent import agent_spec, load_config  # noqa: E402
from ai_gateway.gateway import AIGateway, discover_providers  # noqa: E402
from ai_gateway.tools import GatewayError, _safe_path, _validate_public_https, complete_with_tools, execute_tool, tool_health  # noqa: E402
from orchestrator.autoteam import catalog, plan_prompt, sanitize_prompt, select_skills  # noqa: E402
from shared.bus import Bus  # noqa: E402
from runtime import daemon  # noqa: E402


class FakeGateway:
    providers = [object()]

    def __init__(self, outputs):
        self.outputs = list(outputs)
        self.calls = []

    def complete(self, agent, messages, **kwargs):
        self.calls.append([dict(m) for m in messages])
        return type("Result", (), {"text": self.outputs.pop(0), "provider": "mock-test", "model": "unit",
                                    "usage": {}, "attempts": 1, "elapsed_ms": 0, "finish_reason": "stop"})()


class RuntimeTest(unittest.TestCase):
    def test_gateway_is_primary_provider_and_reads_backend_env_names(self):
        names = ["GATEWAY_API_KEY", "AI_GATEWAY_API_KEY", "AI_GATEWAY_BASE_URL", "CROWLLM_API_KEY",
                 "KITANI_API_KEY", "INFERCOM_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY",
                 "AI_API_KEY", "AI_UPSTREAM_KEY", "COARENA_API_KEY", "AHURA_API_KEY",
                 "OPENAI_API_KEY", "OPENROUTER_API_KEY", "DEEPSEEK_API_KEY", "ANTHROPIC_API_KEY"]
        saved = {name: os.environ.get(name) for name in names}
        try:
            for name in names:
                os.environ.pop(name, None)
            os.environ.update({"GATEWAY_API_KEY": "unit-secret-gateway-key",
                               "CROWLLM_API_KEY": "unit-secret-crowllm-key"})
            providers = discover_providers()
            self.assertEqual([p.name for p in providers], ["AI_GATEWAY", "CROWLLM"])
            self.assertEqual(providers[0].base_url, "http://127.0.0.1:4000/v1")
            self.assertEqual(providers[0].model, "uncensored-strong")
            self.assertEqual(providers[0].api_key, "unit-secret-gateway-key")
            self.assertNotIn("unit-secret-gateway-key", json.dumps(providers[0].describe()))
            self.assertNotIn("AHURA", [p.name for p in providers])
            self.assertNotIn("COARENA", [p.name for p in providers])
        finally:
            for name, value in saved.items():
                if value is None:
                    os.environ.pop(name, None)
                else:
                    os.environ[name] = value

    def test_all_dev_roles_are_available_and_listed(self):
        config = load_config()
        keys = {row["key"] for row in config["agents"]}
        self.assertGreaterEqual(len(keys), 25)
        for key in ("researcher", "dependency-auditor", "i18n-auditor", "api-contract", "security"):
            self.assertIn(key, keys)
        self.assertEqual(agent_spec(config, "security")["key"], "security")

    def test_auto_team_selects_roles_skills_tools_and_persists_specialists_without_prompt(self):
        with tempfile.TemporaryDirectory() as tmp:
            prompt = "پیاده‌سازی ابزارهای ایجنت و اسکیل‌های محلی با تست و کنترل امنیت"
            plan = plan_prompt(prompt, run_dir=Path(tmp), max_agents=4)
            self.assertGreaterEqual(len(plan["agents"]), 2)
            self.assertLessEqual(len(plan["agents"]), 4)
            self.assertTrue(plan["tasks"])
            self.assertTrue(all(task["apply"] is False for task in plan["tasks"]))
            self.assertTrue(set(plan["tools"]).issubset(set(catalog()["tools"])))
            profiles_path = Path(tmp) / "generated-agents.json"
            profiles = json.loads(profiles_path.read_text(encoding="utf-8"))
            self.assertTrue(profiles)
            self.assertNotIn(prompt, profiles_path.read_text(encoding="utf-8"))
            with patch.dict(os.environ, {"MA_RUN_DIR": tmp}):
                generated = agent_spec(load_config(), plan["tasks"][0]["agent"])
                parent = agent_spec(load_config(), generated["key"].replace("auto-", "")) if False else None
            self.assertTrue(generated.get("auto_generated"))
            self.assertIn("تخصص خودکار", generated["system"])
            self.assertEqual(generated["writes"], agent_spec(load_config(), profiles[generated["key"]]["parent_key"])["writes"])

    def test_prompts_redact_inline_and_configured_credentials_before_planning(self):
        configured_name = "AI_API_KEY"
        previous = os.environ.get(configured_name)
        os.environ[configured_name] = "configured-provider-secret-123"
        try:
            prompt = ("Review API_KEY=inline-secret-value-123 and client_secret: 'another-secret-value' "
                      "then redact Bearer abcdefghijklmnopqrstuvwxyz012345")
            sanitized = sanitize_prompt(prompt)
            for secret in ("inline-secret-value-123", "another-secret-value",
                           "abcdefghijklmnopqrstuvwxyz012345", "configured-provider-secret-123"):
                self.assertNotIn(secret, sanitized)
            with tempfile.TemporaryDirectory() as tmp:
                plan = plan_prompt(prompt, run_dir=Path(tmp), max_agents=2)
                serialized = json.dumps(plan)
                self.assertNotIn("inline-secret-value-123", serialized)
                self.assertNotIn("another-secret-value", serialized)
                self.assertNotIn("abcdefghijklmnopqrstuvwxyz012345", serialized)
        finally:
            if previous is None:
                os.environ.pop(configured_name, None)
            else:
                os.environ[configured_name] = previous

    def test_explicit_apply_never_grants_every_parallel_task_write_access(self):
        with tempfile.TemporaryDirectory() as tmp:
            plan = plan_prompt("پیاده‌سازی API و تست امنیتی", run_dir=Path(tmp), apply=True, max_agents=4)
            writable = [task for task in plan["tasks"] if task["apply"]]
            self.assertLessEqual(len(writable), 1)
            for task in plan["tasks"]:
                self.assertIn(task["agent"], json.loads((Path(tmp) / "generated-agents.json").read_text()).keys())

    def test_skill_selector_uses_only_matching_enabled_builtin_skills(self):
        selected = select_skills("audit security and check repository health", ["repo-health"])
        self.assertEqual([item["name"] for item in selected], ["repo-health"])
        self.assertEqual(selected[0]["risk"], "low")

    def test_read_tools_work_and_path_traversal_is_rejected(self):
        result = execute_tool("repo_read_file", {"path": "multi-agent/README.md"}, ROOT)
        self.assertIn("Task Board", result)
        with self.assertRaises(GatewayError):
            _safe_path(ROOT, "../../etc/passwd")
        with self.assertRaises(GatewayError):
            _safe_path(ROOT, "backend/.env")

    def test_tool_loop_executes_allowlisted_call_and_treats_result_as_data(self):
        fake = FakeGateway([
            '<tool_call>{"name":"tool_health","arguments":{}}</tool_call>',
            "گزارش نهایی ابزارها.",
        ])
        result = complete_with_tools(fake, "qa", [{"role": "system", "content": "test"},
                                                     {"role": "user", "content": "check"}],
                                     tool_ids=["tool_health"], root=ROOT, temperature=0, max_tokens=100,
                                     timeout_s=1, max_retries=0)
        self.assertEqual(result.text, "گزارش نهایی ابزارها.")
        self.assertEqual(len(fake.calls), 2)
        self.assertIn("<tool_result>", fake.calls[1][-1]["content"])
        self.assertIn('"runnable"', fake.calls[1][-1]["content"])

    def test_tool_loop_refuses_unselected_shell_tool(self):
        fake = FakeGateway([
            '<tool_call>{"name":"shell.execute","arguments":{"command":"id"}}</tool_call>',
            "درخواست ابزار رد شد.",
        ])
        complete_with_tools(fake, "qa", [{"role": "system", "content": "test"}],
                            tool_ids=["tool_health"], root=ROOT, temperature=0, max_tokens=100,
                            timeout_s=1, max_retries=0)
        self.assertIn("این ابزار در این وظیفه مجاز نیست", fake.calls[1][-1]["content"])

    def test_fetch_url_refuses_private_ip_before_request(self):
        with self.assertRaises(GatewayError):
            _validate_public_https("https://127.0.0.1/private")
        with self.assertRaises(GatewayError):
            _validate_public_https("http://example.com/not-tls")

    def test_tool_catalog_marks_uninstalled_and_keyed_capabilities_honestly(self):
        health = tool_health()
        self.assertIn("repo_read_file", health["runnable"])
        self.assertIn("web_search", health["needs_setup"])
        data = catalog()
        self.assertGreaterEqual(len(data["agents"]), 25)
        self.assertGreaterEqual(len(data["skills"]), 6)

    def test_bus_additive_tools_migration_and_task_storage(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "bus.sqlite3"
            bus = Bus(str(db))
            task = {"task_id": "T-1", "agent": "qa", "tools": ["repo_tree", "run_tests"]}
            bus.add_task(task)
            self.assertEqual(json.loads(bus.get_task("T-1")["tools"]), ["repo_tree", "run_tests"])

    def test_daemon_token_storage_and_loopback_binding_policy(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Path(tmp) / "config"
            with patch.object(daemon, "CONFIG_DIR", cfg), patch.object(daemon, "TOKEN_PATH", cfg / "token"), patch.dict(os.environ, {"MA_DAEMON_TOKEN": ""}):
                token = daemon.get_token()
                self.assertGreaterEqual(len(token), 24)
                self.assertEqual(daemon.get_token(), token)
                self.assertEqual((cfg / "token").stat().st_mode & 0o777, 0o600)
        self.assertTrue(daemon._loopback("127.0.0.1"))
        self.assertFalse(daemon._loopback("0.0.0.0"))
        with self.assertRaises(SystemExit):
            daemon.serve(host="0.0.0.0", port=0)

    def test_daemon_http_auth_and_queue_payload_validation(self):
        with tempfile.TemporaryDirectory() as tmp:
            sock = socket.socket()
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
            sock.close()
            env = dict(os.environ)
            env.update({"MA_DATA_DIR": str(Path(tmp) / "data"), "MA_CONFIG_DIR": str(Path(tmp) / "config"),
                        "MA_RUN_DIR": str(Path(tmp) / "runs"), "MA_DAEMON_TOKEN": ""})
            process = subprocess.Popen([sys.executable, str(ROOT / "multi-agent/scripts/cli.py"), "daemon",
                                        "--port", str(port), "--run-dir", str(Path(tmp) / "runs")],
                                       cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                base = f"http://127.0.0.1:{port}"
                deadline = time.time() + 5
                while time.time() < deadline:
                    try:
                        urllib.request.urlopen(base + "/health", timeout=0.2)
                    except urllib.error.HTTPError as exc:
                        if exc.code == 401:
                            break
                    except OSError:
                        time.sleep(0.05)
                token_file = Path(tmp) / "config" / "daemon.token"
                self.assertTrue(token_file.is_file(), "daemon did not initialize its local token")
                token = token_file.read_text(encoding="utf-8").strip()
                req = urllib.request.Request(base + "/health", headers={"Authorization": "Bearer " + token})
                with urllib.request.urlopen(req, timeout=2) as response:
                    self.assertTrue(json.loads(response.read())["ok"])
                bad_payload = json.dumps({"task": "test", "apply": "yes"}).encode()
                bad = urllib.request.Request(base + "/v1/tasks", data=bad_payload,
                    headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"}, method="POST")
                with self.assertRaises(urllib.error.HTTPError) as caught:
                    urllib.request.urlopen(bad, timeout=2)
                self.assertEqual(caught.exception.code, 400)
            finally:
                process.terminate()
                try:
                    process.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=3)


if __name__ == "__main__":
    unittest.main(verbosity=2)
