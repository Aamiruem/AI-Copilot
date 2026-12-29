"""Comprehensive unit and integration tests for Skydive AI OS (single-folder layout)."""

from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

TEST_DATA_DIR = Path(tempfile.mkdtemp(prefix="skydive_test_"))
os.environ["SKYDIVE_DATA_DIR"] = str(TEST_DATA_DIR)

ROOT_DIR = Path(__file__).resolve().parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

import uvicorn  # noqa: E402

from intent_engine import IntentEngine  # noqa: E402
from main import app  # noqa: E402
from pc_control import (  # noqa: E402
    classify_command_risk,
    scan_and_organize_directory,
)
from rag_engine import rag_engine  # noqa: E402
from scheduler import BackgroundScheduler, list_workflows  # noqa: E402
from social_ml import social_ml  # noqa: E402
from social_service import create_post, dispatch_due_posts, update_post_status  # noqa: E402
from telemetry_ml import telemetry_ml  # noqa: E402


class SkydiveTestSuite(unittest.TestCase):
    @classmethod
    def tearDownClass(cls) -> None:
        shutil.rmtree(TEST_DATA_DIR, ignore_errors=True)

    def test_intent_classifier_and_online_training(self) -> None:
        engine = IntentEngine(models_dir=TEST_DATA_DIR / "models")
        p1 = engine.predict("check cpu and ram usage")
        self.assertEqual(p1.intent, "system_status")
        self.assertGreater(p1.confidence, 0.35)

        p2 = engine.predict("write a linkedin post about ai agents")
        self.assertEqual(p2.intent, "social_generate")
        self.assertIn("linkedin", p2.entities["platforms"])

        p3 = engine.predict("create automated task every 15 minutes")
        self.assertEqual(p3.entities["interval_minutes"], 15)

        train_res = engine.add_training_sample("ping my cloud social hook daily", "social_schedule")
        self.assertGreaterEqual(train_res["custom_sample_count"], 1)

    def test_telemetry_ml_snapshot_and_forecast(self) -> None:
        snap = telemetry_ml.collect_snapshot(persist=False)
        self.assertIn("cpu_percent", snap)
        self.assertIn("health_score", snap)
        self.assertGreaterEqual(snap["health_score"], 0.0)
        self.assertLessEqual(snap["health_score"], 100.0)

        telemetry_ml.collect_snapshot(persist=False)
        forecast = telemetry_ml.forecast(steps=4)
        self.assertEqual(len(forecast["cpu_forecast"]), 4)
        self.assertEqual(len(forecast["memory_forecast"]), 4)

        procs = telemetry_ml.get_top_processes(limit=5)
        self.assertGreater(len(procs), 0)

    def test_rag_hybrid_indexing_and_retrieval(self) -> None:
        rag_engine.index_text(
            title="skydive_test_note.md",
            text="Skydive uses TruncatedSVD latent semantic indexing and KMeans clustering for local files.",
            source_path="test://note",
            category="AI & Data",
        )
        res = rag_engine.query("How does Skydive index local files semantically?")
        self.assertGreater(len(res["results"]), 0)
        self.assertEqual(res["results"][0]["title"], "skydive_test_note.md")

    def test_social_ml_scoring_and_synthesis(self) -> None:
        strong = (
            "5 ways Skydive AI saved us 10 hours/week automating PC diagnostics!\n\n"
            "Real-time telemetry + ML engagement scoring in one fast stack.\n"
            "What workflow would you automate first? #AI #Automation #Python"
        )
        weak = "ok"
        pred_strong = social_ml.predict_engagement(strong, platform="linkedin", media_type="image", hour=10)
        pred_weak = social_ml.predict_engagement(weak, platform="linkedin", media_type="none", hour=3)
        self.assertGreater(pred_strong["score"], pred_weak["score"])

        heatmap = social_ml.best_times_heatmap("x")
        self.assertEqual(len(heatmap), 24)

    def test_pc_risk_classifier_and_file_organizer(self) -> None:
        self.assertEqual(classify_command_risk("Get-Date")[0], "safe")
        self.assertEqual(classify_command_risk("Start-Process notepad")[0], "moderate")
        self.assertEqual(classify_command_risk("format c:")[0], "blocked")
        for cmd in (
            "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 8 Name,Id,CPU",
            "Get-Service | Where-Object {$_.Status -eq 'Running'} | Select-Object -First 12 Name,Status",
            "systeminfo | Select-String 'OS Name|OS Version|System Up Time'",
            "Get-Volume | Select-Object DriveLetter,FileSystemLabel,SizeRemaining",
            "ipconfig",
        ):
            self.assertEqual(classify_command_risk(cmd)[0], "safe", cmd)
        for cmd in (
            "Get-Date; Restart-Service Spooler",
            "Get-Date\nRestart-Service Spooler",
            "Get-Date & calc",
            "Get-Date | Invoke-Expression",
            "echo $(calc)",
            "echo hi > notes.txt",
            "Get-Process | Where-Object {calc}",
            "Get-Content \\\\server\\share\\file.txt",
            "ipconfig /release",
            "git log --output=notes.txt",
            "dirty.exe",
            "echo 'a | calc",
            "echo 'a' | calc 'b'",
            "whoami --% ' | calc '",
            "mkdir demo; calc",
        ):
            self.assertEqual(classify_command_risk(cmd)[0], "high", cmd)

        org_dir = TEST_DATA_DIR / "org_demo"
        org_dir.mkdir(parents=True, exist_ok=True)
        (org_dir / "script.py").write_text("print('hello skydive')", encoding="utf-8")
        (org_dir / "notes.md").write_text("# Skydive launch notes", encoding="utf-8")

        preview = scan_and_organize_directory(str(org_dir), dry_run=True)
        self.assertEqual(preview["total_files"], 2)
        self.assertTrue((org_dir / "script.py").exists())

        applied = scan_and_organize_directory(str(org_dir), dry_run=False)
        self.assertEqual(applied["total_files"], 2)
        self.assertFalse((org_dir / "script.py").exists())
        self.assertTrue((org_dir / "code_engineering" / "script.py").exists())

    def test_builtin_workflows_run_and_approved_posts_get_a_time(self) -> None:
        BackgroundScheduler._check_due_workflows()
        for wf in list_workflows():
            self.assertEqual(wf["run_count"], 1, wf["name"])
            self.assertIsNotNone(wf["next_run_at"])
        BackgroundScheduler._check_due_workflows()
        self.assertTrue(all(wf["run_count"] == 1 for wf in list_workflows()))

        post = create_post(platform="x", content="Hello", status="pending_approval")
        approved = update_post_status(post["id"], "scheduled")
        self.assertGreater(datetime.fromisoformat(approved["scheduled_at"]), datetime.now(timezone.utc))
        self.assertNotIn(post["id"], dispatch_due_posts()["dispatched"])
        update_post_status(post["id"], "scheduled", "2020-01-01T09:00:00+00:00")
        self.assertIn(post["id"], dispatch_due_posts()["dispatched"])

    def _status(self, url: str, headers: dict, method: str = "GET") -> int:
        req = urllib.request.Request(url, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                return resp.status
        except urllib.error.HTTPError as exc:
            return exc.code

    @staticmethod
    def _http_json(method: str, url: str, payload: dict | None = None) -> tuple[int, dict]:
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        headers = {"Content-Type": "application/json"} if data is not None else {}
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))

    def test_fastapi_end_to_end_endpoints(self) -> None:
        port = 18766
        base = f"http://127.0.0.1:{port}"
        config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error")
        server = uvicorn.Server(config)
        thread = threading.Thread(target=server.run, daemon=True)
        thread.start()
        try:
            for _ in range(40):
                try:
                    code, body = self._http_json("GET", f"{base}/api/health")
                    if code == 200 and body.get("status") == "ok":
                        break
                except Exception:
                    time.sleep(0.15)
            else:
                self.fail("Uvicorn test server failed to start in time")

            apps = f"{base}/api/system/apps"
            self.assertEqual(self._status(apps, {"Origin": base}), 200)
            self.assertEqual(self._status(apps, {"Origin": "https://other-site.example"}), 403)
            self.assertEqual(self._status(apps, {"Origin": "null"}), 403)
            self.assertEqual(self._status(apps, {"Sec-Fetch-Site": "cross-site"}), 403)
            self.assertEqual(self._status(apps, {"Host": "rebind.example"}), 403)
            with urllib.request.urlopen(f"{base}/api/health", timeout=15) as resp:
                self.assertIn("frame-ancestors 'self' http://127.0.0.1:5173", resp.headers["Content-Security-Policy"])
            if (ROOT_DIR / "dist" / "index.html").exists():
                with urllib.request.urlopen(f"{base}/..%2fconfig.py", timeout=15) as resp:
                    self.assertIn(b"<!doctype html>", resp.read())

            code, cmd_body = self._http_json("POST", f"{base}/api/system/commands", {"command": "Get-Date"})
            self.assertEqual(code, 200)
            self.assertEqual(cmd_body["status"], "executed")

            code, mod_body = self._http_json(
                "POST", f"{base}/api/system/commands", {"command": "New-Item -ItemType Directory demo"}
            )
            self.assertEqual(code, 200)
            self.assertEqual(mod_body["status"], "pending_approval")
            cmd_id = mod_body["id"]
            code, rej_body = self._http_json("POST", f"{base}/api/system/commands/{cmd_id}/reject", {})
            self.assertEqual(code, 200)
            self.assertEqual(rej_body["status"], "rejected")
            self.assertEqual(self._status(f"{base}/api/system/commands/{cmd_id}/approve", {}, "POST"), 403)

            code, gen_body = self._http_json(
                "POST",
                f"{base}/api/social/generate",
                {"topic": "Skydive Launch", "platform": "linkedin", "variants": 2},
            )
            self.assertEqual(code, 200)
            variants = gen_body["variants"]
            self.assertEqual(len(variants), 2)

            code, created_post = self._http_json(
                "POST",
                f"{base}/api/social/posts",
                {
                    "platform": "linkedin",
                    "topic": "Skydive Launch",
                    "content": variants[0]["content"],
                    "media_type": "image",
                    "status": "pending_approval",
                },
            )
            self.assertEqual(code, 200)
            post_id = created_post["id"]

            code, pub_body = self._http_json("POST", f"{base}/api/social/posts/{post_id}/publish", {})
            self.assertEqual(code, 200)
            self.assertEqual(pub_body["status"], "simulated")

            code, wfs = self._http_json("GET", f"{base}/api/workflows")
            self.assertEqual(code, 200)
            wf_id = wfs["workflows"][0]["id"]
            code, wf_run = self._http_json("POST", f"{base}/api/workflows/{wf_id}/run", {})
            self.assertEqual(code, 200)
            self.assertEqual(wf_run["status"], "success")

            code, chat = self._http_json(
                "POST",
                f"{base}/api/assistant/chat",
                {"message": "check system cpu and ram health", "voice": False},
            )
            self.assertEqual(code, 200)
            self.assertEqual(chat["intent"], "system_status")

            code, stats = self._http_json("GET", f"{base}/api/ml/stats")
            self.assertEqual(code, 200)
            self.assertIn("intent_classifier", stats)
        finally:
            server.should_exit = True
            thread.join(timeout=5)


if __name__ == "__main__":
    unittest.main(verbosity=2)
