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
from http.server import BaseHTTPRequestHandler, HTTPServer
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
    check_may_organize,
    classify_command_risk,
    list_places,
    scan_and_organize_directory,
    terminate_process_safe,
    undo_organize,
)
from rag_engine import rag_engine  # noqa: E402
from router_assistant import ChatRequest, _infer_pc_command, assistant_chat  # noqa: E402
from scheduler import BackgroundScheduler, create_workflow, list_workflows  # noqa: E402
from social_ml import social_ml  # noqa: E402
from social_service import (  # noqa: E402
    check_webhook,
    create_connector,
    create_post,
    dispatch_due_posts,
    publish_post,
    test_connector,
    update_post_status,
)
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

        org_dir = TEST_DATA_DIR / "workspace" / "org_demo"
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

        back = undo_organize(applied["undo_id"])
        self.assertEqual((back["restored"], back["errors"]), (2, []))
        self.assertTrue((org_dir / "script.py").exists())
        self.assertFalse((org_dir / "code_engineering").exists())
        with self.assertRaises(KeyError):
            undo_organize(applied["undo_id"])

        # an undo never replaces a file that has taken the old name since
        again = scan_and_organize_directory(str(org_dir), dry_run=False)
        (org_dir / "notes.md").write_text("newer", encoding="utf-8")
        back = undo_organize(again["undo_id"])
        self.assertEqual((back["restored"], back["can_retry"]), (1, True))
        self.assertEqual((org_dir / "notes.md").read_text(encoding="utf-8"), "newer")

    def test_only_folders_of_loose_files_are_organized(self) -> None:
        for bad in (Path.home(), Path(Path.home().anchor), ROOT_DIR, TEST_DATA_DIR / "models"):
            with self.assertRaises(ValueError, msg=str(bad)):
                check_may_organize(str(bad))
        if os.name == "nt":
            with self.assertRaises(ValueError):
                check_may_organize(os.environ["SystemRoot"] + "\\System32")
        for place in list_places():
            check_may_organize(place["path"])

        hidden = TEST_DATA_DIR / "workspace" / "partly"
        hidden.mkdir(parents=True)
        for name in ("film.mp4.crdownload", ".secret", "photo.png"):
            (hidden / name).write_text("x", encoding="utf-8")
        found = scan_and_organize_directory(str(hidden), dry_run=True)
        self.assertEqual([f["name"] for f in found["files"]], ["photo.png"])

    def test_readings_close_together_share_one_result(self) -> None:
        first = telemetry_ml.collect_snapshot()
        self.assertIs(telemetry_ml.collect_snapshot(), first)

        stop = time.monotonic() + 1.7  # keep one core busy, then read from a thread that has never asked before
        while time.monotonic() < stop:
            sum(range(1000))
        got: list[dict] = []
        reader = threading.Thread(target=lambda: got.append(telemetry_ml.collect_snapshot()))
        reader.start()
        reader.join()
        self.assertGreater(got[0]["cpu_percent"], 2.0)
        telemetry_ml.forget_processes()
        procs = telemetry_ml.get_top_processes(limit=40)
        self.assertLessEqual(sum(p["cpu_percent"] for p in procs), 130.0)
        self.assertTrue(all("detail" in p for p in procs))
        with self.assertRaises(ValueError):
            terminate_process_safe(os.getppid(), "some-other-name.exe")

    def test_posts_are_only_called_sent_when_they_were(self) -> None:
        got: list[dict] = []

        class Hook(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                got.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
                self.send_response(500 if "fail" in self.path else 204)
                self.end_headers()

            def log_message(self, *args: object) -> None:
                pass

        hook = HTTPServer(("127.0.0.1", 0), Hook)
        threading.Thread(target=hook.serve_forever, daemon=True).start()
        try:
            base = f"http://127.0.0.1:{hook.server_port}"
            good = create_connector("Hook", "multi", "webhook", {"webhook_url": f"{base}/ok"})
            broken = create_connector("Broken", "multi", "webhook", {"webhook_url": f"{base}/fail"})
            post = create_post(platform="x", content="Hello #real", connector_id=good["id"])

            practice = publish_post(post["id"], "conn-local-sim")
            self.assertEqual((practice["status"], practice["published_at"], got), ("simulated", None, []))
            failed = publish_post(post["id"], broken["id"])
            self.assertEqual((failed["status"], failed["published_at"]), ("failed", None))
            self.assertIn("HTTP 500", failed["delivery_log"])
            sent = publish_post(post["id"], good["id"])
            self.assertEqual(sent["status"], "published")
            self.assertEqual(got[-1]["content"], "Hello #real")
            with self.assertRaises(ValueError):  # never twice
                publish_post(post["id"], good["id"])
            self.assertEqual(len(got), 2)
            self.assertTrue(test_connector(good["id"])["ok"])
        finally:
            hook.shutdown()
            hook.server_close()

        gone = create_post(platform="x", content="Hi", connector_id="conn-removed")
        self.assertEqual(publish_post(gone["id"])["status"], "failed")
        self.assertTrue(check_webhook("discord", "https://discord.com/api/webhooks/1/abc"))
        for kind, url in (
            ("discord", "https://discord.com.evil.example/api/webhooks/1/abc"),
            ("discord", "https://discord.com/channels/1"),
            ("slack", "http://hooks.slack.com/services/x"),
            ("webhook", "http://192.168.1.1/x"),
            ("webhook", "file:///c:/x"),
            ("x_api", "https://api.x.com/2/tweets"),
        ):
            with self.assertRaises(ValueError, msg=url):
                check_webhook(kind, url)

    def test_workflows_that_cannot_work_are_refused(self) -> None:
        for action, config in (
            ("unknown", {}),
            ("safe_powershell", {"command": "Remove-Item notes.txt"}),
            ("workspace_smart_scan", {"directory": "Z:\\no such folder"}),
            ("workspace_smart_scan", {"directory": str(ROOT_DIR), "dry_run": False}),
        ):
            with self.assertRaises(ValueError, msg=str(config)):
                create_workflow("Bad", "", "pc", 5, action, config)

    def test_chat_does_not_guess_a_command(self) -> None:
        self.assertEqual(_infer_pc_command("describe the zip file", {}), (None, None))
        self.assertEqual(_infer_pc_command("open spotify", {}), (None, None))
        self.assertEqual(_infer_pc_command("open notepad", {}), (None, "notepad"))
        self.assertEqual(_infer_pc_command("show my ip", {}), ("ipconfig", None))
        joke = assistant_chat(ChatRequest(message="tell me a joke"))
        self.assertEqual(joke["intent"], "general_chat")
        self.assertIn("No AI is connected", joke["message"]["content"])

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
