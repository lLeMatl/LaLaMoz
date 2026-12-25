#!/usr/bin/env python3
"""Dependency-free checks for Persian GGML priority and faster-whisper fallback."""
import asyncio
import importlib.util
import json
import pathlib
import sys
import tempfile
import threading
import time
import types
import unittest
from unittest.mock import patch


SERVICE_PATH = pathlib.Path(__file__).resolve().parents[1] / "backend/arman_speech/service.py"
SPEC = importlib.util.spec_from_file_location("arman_speech_fallback_test", SERVICE_PATH)
SERVICE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SERVICE)


class PersianSTTFallbackTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tempdir.name)
        self.ggml = self.root / "ggml-base-persian-q8_0.bin"
        self.ggml.touch()
        self.small = self.root / "faster-whisper-small"
        self.small.mkdir()
        (self.small / "model.bin").touch()
        self.old_paths = SERVICE.STT_MODEL_DIR, SERVICE.STT_FALLBACK_MODEL_DIR, SERVICE.STT_GGML
        SERVICE.STT_MODEL_DIR = str(self.small)
        SERVICE.STT_FALLBACK_MODEL_DIR = str(self.small)
        SERVICE.STT_GGML = str(self.ggml)
        SERVICE._stt.update(engine=None, model=None, model_name=None, error=None, fallback_reason=None)

    def tearDown(self):
        SERVICE.STT_MODEL_DIR, SERVICE.STT_FALLBACK_MODEL_DIR, SERVICE.STT_GGML = self.old_paths
        SERVICE._stt.update(engine=None, model=None, model_name=None, error=None, fallback_reason=None)
        self.tempdir.cleanup()

    @staticmethod
    def fake_cpp_module(model_class):
        package = types.ModuleType("pywhispercpp")
        package.__path__ = []
        model_module = types.ModuleType("pywhispercpp.model")
        model_module.Model = model_class
        return {"pywhispercpp": package, "pywhispercpp.model": model_module}

    def test_prefers_persian_q8_ggml(self):
        class Model:
            def __init__(self, path, **kwargs):
                self.path, self.kwargs = path, kwargs

        with patch.dict(sys.modules, self.fake_cpp_module(Model)):
            result = SERVICE._load_stt()
        self.assertEqual(result["engine"], "whisper.cpp")
        self.assertEqual(result["model_name"], "whisper-base-persian-q8_0")
        self.assertEqual(result["model"].kwargs["language"], "fa")
        self.assertEqual(result["model"].kwargs["n_threads"], 2)
        self.assertEqual(result["model"].kwargs["beam_search"], {"beam_size": 5, "patience": -1.0})

    def test_falls_back_to_small_when_ggml_cannot_load(self):
        class BrokenCppModel:
            def __init__(self, *_args, **_kwargs):
                raise RuntimeError("simulated GGML load failure")

        class FasterWhisperModel:
            def __init__(self, path, **_kwargs):
                self.path = path

        fw = types.ModuleType("faster_whisper")
        fw.WhisperModel = FasterWhisperModel
        with patch.dict(sys.modules, {**self.fake_cpp_module(BrokenCppModel), "faster_whisper": fw}):
            with self.assertLogs("arman.speech", level="ERROR"):
                result = SERVICE._load_stt()
        self.assertEqual(result["engine"], "faster-whisper")
        self.assertEqual(result["model_name"], self.small.name)
        self.assertIsNone(result["error"])
        self.assertIn("simulated GGML load failure", result["fallback_reason"])

    def test_uses_small_if_persian_model_file_is_absent(self):
        self.ggml.unlink()

        class Model:
            def __init__(self, path, **_kwargs):
                self.path = path

        fw = types.ModuleType("faster_whisper")
        fw.WhisperModel = Model
        with patch.dict(sys.modules, {"faster_whisper": fw}):
            result = SERVICE._load_stt()
        self.assertEqual(result["engine"], "faster-whisper")
        self.assertEqual(result["model_name"], self.small.name)

    def test_streaming_requires_same_origin_and_csrf_cookie_secret(self):
        class Connection:
            request_headers = {
                "Origin": "https://app.example.test",
                "Host": "app.example.test",
                "X-Forwarded-Proto": "https",
                "Cookie": "csrftoken=secret-token",
            }

        conn = Connection()
        self.assertTrue(SERVICE._ws_auth_valid(conn, "secret-token"))
        self.assertFalse(SERVICE._ws_auth_valid(conn, "wrong-token"))
        conn.request_headers["Origin"] = "https://attacker.example"
        self.assertFalse(SERVICE._ws_auth_valid(conn, "secret-token"))

    def test_streaming_rate_limiter_allows_twenty_per_minute(self):
        SERVICE._ws_rate_buckets.clear()
        self.assertTrue(all(SERVICE._ws_rate_allowed("192.0.2.1") for _ in range(20)))
        self.assertFalse(SERVICE._ws_rate_allowed("192.0.2.1"))

    def test_ws_port_avoids_deploy_webhook_port(self):
        self.assertNotEqual(SERVICE.WS_PORT, 8766)
        self.assertEqual(SERVICE.WS_PORT, 8767)

    def test_clean_transcript_strips_replacement_char(self):
        self.assertEqual(SERVICE._clean_transcript("\ufffdسلام   آرمان\ufffd"), "سلام آرمان")
        self.assertEqual(SERVICE._clean_transcript("\ufffd"), "")

    def test_ws_reset_short_commit_overflow_and_nonblocking_sem(self):
        SERVICE._ws_rate_buckets.clear()

        class FakeConn:
            def __init__(self, incoming):
                self.request_headers = {
                    "Origin": "https://app.example.test",
                    "Host": "app.example.test",
                    "X-Forwarded-Proto": "https",
                    "Cookie": "csrftoken=tok123",
                    "X-Real-IP": "198.51.100.7",
                }
                self._incoming = list(incoming)
                self.sent = []
                self.closed = []

            async def recv(self):
                if not self._incoming:
                    raise RuntimeError("eof")
                return self._incoming.pop(0)

            async def send(self, data):
                self.sent.append(json.loads(data))

            async def close(self, code=1000, reason=""):
                self.closed.append((code, reason))

            def __aiter__(self):
                return self

            async def __anext__(self):
                if not self._incoming:
                    raise StopAsyncIteration
                item = self._incoming.pop(0)
                if callable(item):
                    return item()
                return item

        seen_audio = []
        loop_ticks = 0

        def fake_transcribe(audio, _mime):
            seen_audio.append(audio)
            time.sleep(0.08)
            return "\ufffdخانه" if audio.startswith(b"GOOD") else "BAD"

        def hold_sem_briefly():
            SERVICE._stt_sem.acquire()
            threading.Timer(0.08, SERVICE._stt_sem.release).start()
            return json.dumps({"action": "commit", "id": 2})

        incoming = [
            json.dumps({"action": "auth", "csrf": "tok123"}),
            b"STALE" * 100,
            json.dumps({"action": "reset"}),
            b"GOOD" * 64,  # 256 bytes (< 4096, >= 128)
            json.dumps({"action": "commit", "id": 1}),
            b"GOOD" * 80,
            hold_sem_briefly,
            b"X" * 2000,  # exceeds patched tiny cap
            json.dumps({"action": "commit", "id": 3}),
        ]
        conn = FakeConn(incoming)

        async def run():
            nonlocal loop_ticks
            done = asyncio.Event()

            async def ticker():
                nonlocal loop_ticks
                while not done.is_set():
                    loop_ticks += 1
                    await asyncio.sleep(0.01)

            task = asyncio.create_task(ticker())
            try:
                await SERVICE._ws_handler(conn)
            finally:
                done.set()
                await task

        with patch.object(SERVICE, "stt_transcribe", side_effect=fake_transcribe), \
             patch.object(SERVICE, "_WS_ROLLING_SECONDS", 1.0), \
             patch.object(SERVICE, "_WS_BYTES_PER_SEC", 1024), \
             patch.object(SERVICE, "_WS_PARTIAL_EVERY", 99.0):
            asyncio.run(run())

        self.assertEqual(conn.closed, [])
        self.assertEqual(seen_audio, [b"GOOD" * 64, b"GOOD" * 80])
        finals = [m for m in conn.sent if m.get("type") == "final"]
        self.assertEqual(len(finals), 3)
        self.assertEqual((finals[0]["id"], finals[0]["complete"], finals[0]["text"]), (1, True, "\ufffdخانه"))
        self.assertEqual((finals[1]["id"], finals[1]["complete"]), (2, True))
        self.assertEqual((finals[2]["id"], finals[2]["complete"]), (3, False))
        # Event loop kept ticking while executor waited for semaphore and ran stt_transcribe.
        self.assertGreaterEqual(loop_ticks, 4)


if __name__ == "__main__":
    unittest.main()
