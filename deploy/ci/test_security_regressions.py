"""Regression tests for deployment credential/log handling (stdlib only)."""
from __future__ import annotations

import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import urllib.request
from unittest import mock

from arman_probe import parse as parse_arman_probe
from github_api import open_https
from health_scalars import parse as parse_health_scalars
from sanitize_log import sanitize_text


ROOT = Path(__file__).resolve().parents[2]


class LogSanitizerTests(unittest.TestCase):
    def test_credentials_and_unknown_assignments_are_not_published(self):
        raw = "\n".join([
            "app_dir=/opt/aop",
            "AI_API_KEY=fake-api-secret",
            "DATABASE_URL=postgres://user:fake-db-password@host/db",
            "Authorization: Bearer fake-bearer",
            "pwd: fake-pwd",
            "Cookie: sessionid=fake-session",
            "https://example.test/reset?token=fake-url-token",
            "host=https://user:fake-url-password@example.test",
            "host=https://example.test",
            "SESSION_COOKIE_AGE=315360000",
            "health_json={\"ai_proxy\":true}",
            "{\"status\":\"ok\",\"ai_provider\":{\"base_url\":\"https://user:fake-db-password@example.test\"}}",
            "health_check=ok",
            "-----BEGIN OPENSSH PRIVATE KEY-----",
            "fake-private-key-material",
            "-----END OPENSSH PRIVATE KEY-----",
            "normal status line",
        ]) + "\n"
        cleaned = sanitize_text(raw)
        for value in (
            "fake-api-secret", "fake-db-password", "fake-bearer",
            "fake-session", "fake-pwd", "fake-url-token", "fake-url-password", "fake-private-key-material",
        ):
            self.assertNotIn(value, cleaned)
        self.assertIn("app_dir=/opt/aop", cleaned)
        self.assertIn("host=https://example.test", cleaned)
        self.assertIn("SESSION_COOKIE_AGE=315360000", cleaned)
        self.assertIn("health_check=ok", cleaned)
        self.assertIn("normal status line", cleaned)
        self.assertNotIn("base_url", cleaned)

    def test_private_key_variants_and_truncated_blocks_are_redacted(self):
        complete = sanitize_text(
            "normal status\n"
            "-----BEGIN ENCRYPTED PRIVATE KEY-----\n"
            "fake-encrypted-material\n"
            "-----END ENCRYPTED PRIVATE KEY-----\n"
            "normal after\n"
        )
        self.assertNotIn("fake-encrypted-material", complete)
        self.assertIn("normal after", complete)

        truncated = sanitize_text(
            "normal status\n"
            "-----BEGIN DSA PRIVATE KEY-----\n"
            "fake-dsa-material\n"
            "normal after\n"
        )
        self.assertNotIn("fake-dsa-material", truncated)
        self.assertNotIn("normal after", truncated)
        self.assertIn("normal status", truncated)

    def test_file_output_is_private_and_does_not_follow_symlink(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            source = base / "raw.log"
            destination = base / "redacted.log"
            target = base / "target.log"
            source.write_text("AI_API_KEY=fake-file-secret\n", encoding="utf-8")
            target.write_text("unchanged\n", encoding="utf-8")
            destination.symlink_to(target)
            result = subprocess.run(
                ["python3", str(ROOT / "deploy" / "ci" / "sanitize_log.py"),
                 str(source), str(destination)],
                capture_output=True, text=True, check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertFalse(destination.is_symlink())
            self.assertEqual(target.read_text(encoding="utf-8"), "unchanged\n")
            self.assertEqual(destination.stat().st_mode & 0o777, 0o600)
            self.assertNotIn("fake-file-secret", destination.read_text(encoding="utf-8"))


class GithubApiTests(unittest.TestCase):
    def test_insecure_credential_and_unknown_query_urls_are_rejected(self):
        for url in (
            "http://api.github.com/repos/o/r/issues",
            "https://user:fake-password@api.github.com/repos/o/r/issues",
            "https://api.github.com/repos/o/r/issues?token=fake-token",
            "https://api.github.com/repos/o/r/issues#fragment",
        ):
            with self.subTest(url=url), self.assertRaises(ValueError):
                open_https(urllib.request.Request(url), timeout=1)

    def test_safe_github_query_uses_https_opener(self):
        request = urllib.request.Request(
            "https://api.github.com/repos/o/r/issues?state=open&labels=deploy-inventory"
        )
        with mock.patch("github_api.urllib.request.build_opener") as build:
            expected = object()
            build.return_value.open.return_value = expected
            self.assertIs(open_https(request, timeout=1), expected)
            build.return_value.open.assert_called_once_with(request, timeout=1)


class ScalarProbeTests(unittest.TestCase):
    def test_arman_probe_drops_unknown_and_sensitive_lines(self):
        cleaned = parse_arman_probe([
            "info_http=200\n",
            "stt_http=200\n",
            "authorization=Bearer fake-token\n",
            "info={\"base_url\":\"https://fake-secret\"}\n",
            "speech_unit=active\n",
        ])
        self.assertIn("info_http=200", cleaned)
        self.assertIn("stt_http=200", cleaned)
        self.assertIn("speech_unit=active", cleaned)
        self.assertNotIn("fake-token", cleaned)
        self.assertNotIn("fake-secret", cleaned)

    def test_health_scalars_never_return_provider_or_epoch_values(self):
        cleaned = parse_health_scalars(
            '{"status":"ok","db":true,"ai_proxy":false,"registration":true,'
            '"session_days":3650,"ai_provider":{"base_url":"https://fake-secret"},'
            '"onboarding_epoch":"fake-epoch"}'
        )
        self.assertIn("health_status=ok", cleaned)
        self.assertIn("health_session_days=3650", cleaned)
        self.assertNotIn("fake-secret", cleaned)
        self.assertNotIn("fake-epoch", cleaned)
        self.assertEqual(parse_health_scalars("not json"), "health_parse=failed")


class EnvCommandTests(unittest.TestCase):
    def test_env_values_are_literal_and_never_executed_as_shell(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            marker = base / "must-not-exist"
            env_file = base / ".env"
            payload = f"$(touch {marker})"
            env_file.write_text(
                f"COMMAND_SUBSTITUTION={payload}\nQUOTED=\"literal value\"\n",
                encoding="utf-8",
            )
            code = (
                "import os; "
                "print(os.environ['COMMAND_SUBSTITUTION']); "
                "print(os.environ['QUOTED'])"
            )
            result = subprocess.run(
                [sys.executable, str(ROOT / "deploy" / "ci" / "env_command.py"),
                 str(env_file), sys.executable, "-c", code],
                capture_output=True, text=True, check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn(payload, result.stdout)
            self.assertIn("literal value", result.stdout)
            self.assertFalse(marker.exists())

    def test_invalid_assignment_fails_before_command_execution(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            marker = base / "must-not-exist"
            env_file = base / ".env"
            env_file.write_text("BAD KEY=value\n", encoding="utf-8")
            result = subprocess.run(
                [sys.executable, str(ROOT / "deploy" / "ci" / "env_command.py"),
                 str(env_file), sys.executable, "-c", f"from pathlib import Path; Path({str(marker)!r}).touch()"],
                capture_output=True, text=True, check=False,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(marker.exists())
            self.assertNotIn("BAD KEY", result.stderr)

    def test_loader_keys_from_file_fail_closed(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            marker = base / "must-not-exist"
            for key in ("PATH", "PYTHONPATH", "DJANGO_SETTINGS_MODULE", "LD_PRELOAD"):
                with self.subTest(key=key):
                    env_file = base / ".env"
                    env_file.write_text(f"{key}=unsafe\n", encoding="utf-8")
                    result = subprocess.run(
                        [sys.executable, str(ROOT / "deploy" / "ci" / "env_command.py"),
                         str(env_file), sys.executable, "-c",
                         f"from pathlib import Path; Path({str(marker)!r}).touch()"],
                        capture_output=True, text=True, check=False,
                    )
                    self.assertNotEqual(result.returncode, 0)
                    self.assertFalse(marker.exists())

    def test_trusted_parent_loader_settings_survive_without_inherited_bash_env(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            env_file = base / ".env"
            env_file.write_text("SAFE_VALUE=literal\n", encoding="utf-8")
            env = os.environ.copy()
            env["PYTHONPATH"] = "trusted-parent-path"
            env["DJANGO_SETTINGS_MODULE"] = "config.settings.prod"
            env["BASH_ENV"] = str(base / "must-not-load")
            result = subprocess.run(
                [sys.executable, str(ROOT / "deploy" / "ci" / "env_command.py"),
                 str(env_file), sys.executable, "-c",
                 "import os; print(os.environ['SAFE_VALUE']); "
                 "print(os.environ['PYTHONPATH']); "
                 "print(os.environ['DJANGO_SETTINGS_MODULE']); "
                 "print('BASH_ENV' in os.environ)"],
                env=env, capture_output=True, text=True, check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("literal\ntrusted-parent-path\nconfig.settings.prod\nFalse", result.stdout)

    def test_validation_mode_rejects_malformed_and_unsafe_input(self):
        helper = str(ROOT / "deploy" / "ci" / "env_command.py")
        accepted = subprocess.run(
            [sys.executable, helper, "--validate"], input="AI_API_KEY=literal$value\n",
            capture_output=True, text=True, check=False,
        )
        self.assertEqual(accepted.returncode, 0, accepted.stderr)
        for payload in ("not-an-assignment\n", "BAD KEY=value\n", "PATH=/tmp\n"):
            with self.subTest(payload=payload):
                rejected = subprocess.run(
                    [sys.executable, helper, "--validate"], input=payload,
                    capture_output=True, text=True, check=False,
                )
                self.assertNotEqual(rejected.returncode, 0)
                self.assertNotIn(payload.strip(), rejected.stderr)


class PullLatestConfigTests(unittest.TestCase):
    def test_deploy_source_is_parsed_without_shell_evaluation(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            shared = base / "shared"
            shared.mkdir()
            marker = base / "must-not-exist"
            payload = f"$(touch {marker})"
            (shared / "deploy-source.env").write_text(
                f"REPO={payload}\nBRANCH=main\n", encoding="utf-8"
            )
            env = os.environ.copy()
            env["AOP_BASE"] = str(base)
            result = subprocess.run(
                ["bash", str(ROOT / "deploy" / "pull-latest.sh"), "--status"],
                env=env, capture_output=True, text=True, check=False,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(marker.exists())
            self.assertNotIn(payload, result.stderr)


class WebhookSecretTests(unittest.TestCase):
    def _load_receiver(self, base: Path):
        path = ROOT / "deploy" / "webhook-receiver.py"
        spec = importlib.util.spec_from_file_location("aop_test_webhook_receiver", path)
        module = importlib.util.module_from_spec(spec)
        assert spec.loader is not None
        spec.loader.exec_module(module)
        return module

    def test_generated_secret_is_hidden_and_file_is_private(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            old_base = os.environ.get("AOP_BASE")
            old_secret = os.environ.pop("AOP_WEBHOOK_SECRET", None)
            os.environ["AOP_BASE"] = str(base)
            try:
                receiver = self._load_receiver(base)
                secret = receiver.get_secret().decode()
                self.assertTrue(secret)
                self.assertNotIn(secret, receiver.LOG_FILE.read_text())
                self.assertEqual(receiver.SECRET_FILE.stat().st_mode & 0o777, 0o600)
                self.assertEqual(receiver.get_secret(), secret.encode())
            finally:
                if old_base is None:
                    os.environ.pop("AOP_BASE", None)
                else:
                    os.environ["AOP_BASE"] = old_base
                if old_secret is not None:
                    os.environ["AOP_WEBHOOK_SECRET"] = old_secret

    def test_short_secret_fails_closed(self):
        with tempfile.TemporaryDirectory() as temporary:
            old_base = os.environ.get("AOP_BASE")
            old_secret = os.environ.get("AOP_WEBHOOK_SECRET")
            os.environ["AOP_BASE"] = temporary
            os.environ["AOP_WEBHOOK_SECRET"] = "short"
            try:
                receiver = self._load_receiver(Path(temporary))
                with self.assertRaises(RuntimeError):
                    receiver.get_secret()
            finally:
                if old_base is None:
                    os.environ.pop("AOP_BASE", None)
                else:
                    os.environ["AOP_BASE"] = old_base
                if old_secret is None:
                    os.environ.pop("AOP_WEBHOOK_SECRET", None)
                else:
                    os.environ["AOP_WEBHOOK_SECRET"] = old_secret


class SshPinTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("ssh-keygen"), "ssh-keygen is required")
    def test_legacy_fingerprint_alias_must_match_scanned_host_key(self):
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary)
            key = base / "host_key"
            subprocess.run(
                ["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", str(key)],
                check=True, capture_output=True,
            )
            public_key = key.with_suffix(".pub").read_text(encoding="utf-8").strip()
            fingerprint = subprocess.run(
                ["ssh-keygen", "-lf", str(key.with_suffix(".pub"))],
                check=True, capture_output=True, text=True,
            ).stdout.split()[1]
            bin_dir = base / "bin"
            bin_dir.mkdir()
            scanner = bin_dir / "ssh-keyscan"
            scanner.write_text(
                "#!/bin/sh\nprintf '%s\\n' 'example.com " + public_key + "'\n",
                encoding="utf-8",
            )
            scanner.chmod(0o755)
            output = base / "known_hosts"
            env = os.environ.copy()
            env.pop("SSH_HOST_KEY", None)
            env.pop("SSH_HOST_FINGERPRINTS", None)
            env.update({
                "PATH": str(bin_dir) + os.pathsep + env.get("PATH", ""),
                "VPS_HOST_FINGERPRINTS": "",
                "VPS_SSH_FINGERPRINT": "SHA256:wrong",
                "VPS_FINGERPRINT": fingerprint,
                "VPS_SSH_HOST_FINGERPRINT": "",
            })
            result = subprocess.run(
                ["bash", str(ROOT / "deploy" / "ssh-host-key.sh"),
                 "example.com", "22", str(output)],
                env=env, capture_output=True, text=True, check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn(public_key, output.read_text(encoding="utf-8"))

    def test_missing_pin_fails_closed_without_creating_known_hosts(self):
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "known_hosts"
            env = os.environ.copy()
            env.pop("SSH_HOST_KEY", None)
            env.pop("SSH_HOST_FINGERPRINTS", None)
            result = subprocess.run(
                ["bash", str(ROOT / "deploy" / "ssh-host-key.sh"), "example.com", "22", str(output)],
                env=env, capture_output=True, text=True, check=False,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(output.exists())
            self.assertIn("refusing trust-on-first-use", result.stderr)


if __name__ == "__main__":
    unittest.main()
