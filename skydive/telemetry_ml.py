"""Real-time PC Telemetry ML Engine: IsolationForest Anomaly Detection & Forecasting."""

from __future__ import annotations

import re
import threading
import time
from collections import deque
from typing import Any

import numpy as np
import psutil
from sklearn.ensemble import IsolationForest
from sklearn.linear_model import Ridge

from database import db, utc_now_iso


PROCESS_CACHE_SECONDS = 6.0
# CPU and network are measured since the previous reading. Readings closer together than this share one result:
# two in a row would measure almost no time and show 0% or a wild number.
SNAPSHOT_MIN_SECONDS = 1.5
SCRIPT_HOSTS = {"powershell.exe", "pwsh.exe", "python.exe", "pythonw.exe", "node.exe", "cmd.exe", "wscript.exe"}
SCRIPT_NAME = re.compile(r"""([^\\/"'\s]+\.(?:ps1|py|js|mjs|cjs|bat|cmd|vbs))\b""", re.IGNORECASE)


class TelemetryMLEngine:
    """Monitors Windows PC metrics, scores anomalies with IsolationForest, and forecasts load."""

    def __init__(self, history_limit: int = 240) -> None:
        self._lock = threading.RLock()
        self.history: deque[dict[str, Any]] = deque(maxlen=history_limit)
        self._last_net = psutil.net_io_counters()
        self._last_net_ts = time.monotonic()
        self._last_snapshot_ts = float("-inf")
        self._anomaly_model = self._build_initial_detector()
        self._samples_since_fit = 0
        self._procs_lock = threading.Lock()
        self._procs: list[dict[str, Any]] = []
        self._procs_ts = float("-inf")
        self._cpu_last = psutil.cpu_times(percpu=True)
        time.sleep(0.5)  # so the very first reading already covers some time

    def _cpu_per_core(self) -> list[float]:
        """Load of each core since the previous reading. psutil.cpu_percent() keeps that previous reading per thread,
        and the server answers from many threads, so it reported 0% whenever a new one asked."""
        now, last = psutil.cpu_times(percpu=True), self._cpu_last
        self._cpu_last = now
        loads = []
        for new, old in zip(now, last, strict=False):
            busy = (new.user - old.user) + (new.system - old.system)
            total = busy + (new.idle - old.idle)
            loads.append(min(100.0, max(0.0, busy / total * 100.0)) if total > 0 else 0.0)
        return loads

    def _build_initial_detector(self) -> IsolationForest:
        rng = np.random.default_rng(42)
        normal = np.column_stack(
            [
                rng.normal(28.0, 14.0, 180).clip(1.0, 82.0),
                rng.normal(52.0, 12.0, 180).clip(15.0, 85.0),
                rng.normal(55.0, 15.0, 180).clip(10.0, 88.0),
                rng.exponential(180.0, 180).clip(0.0, 4000.0),
                rng.normal(160.0, 35.0, 180).clip(50.0, 320.0),
            ]
        )
        model = IsolationForest(n_estimators=100, contamination=0.06, random_state=42)
        model.fit(normal)
        return model

    def _maybe_retrain_detector(self) -> None:
        if len(self.history) >= 35 and self._samples_since_fit >= 15:
            features = np.array(
                [
                    [
                        item["cpu_percent"],
                        item["memory_percent"],
                        item["disk_percent"],
                        item["net_sent_kbps"] + item["net_recv_kbps"],
                        item["process_count"],
                    ]
                    for item in self.history
                ],
                dtype=float,
            )
            model = IsolationForest(n_estimators=100, contamination=0.07, random_state=42)
            model.fit(features)
            self._anomaly_model = model
            self._samples_since_fit = 0

    def collect_snapshot(self, persist: bool = False) -> dict[str, Any]:
        with self._lock:
            now_mono = time.monotonic()
            if self.history and now_mono - self._last_snapshot_ts < SNAPSHOT_MIN_SECONDS:
                snapshot = self.history[-1]
                if persist:
                    self._save(snapshot)
                return snapshot
            self._last_snapshot_ts = now_mono
            cpu_per_core = self._cpu_per_core()
            cpu_total = sum(cpu_per_core) / max(1, len(cpu_per_core))
            mem = psutil.virtual_memory()

            try:
                disk = psutil.disk_usage("C:\\")
            except Exception:
                disk = psutil.disk_usage("/")

            net = psutil.net_io_counters()
            dt = max(now_mono - self._last_net_ts, 0.2)
            sent_kbps = max(0.0, ((net.bytes_sent - self._last_net.bytes_sent) * 8.0 / 1000.0) / dt)
            recv_kbps = max(0.0, ((net.bytes_recv - self._last_net.bytes_recv) * 8.0 / 1000.0) / dt)
            self._last_net = net
            self._last_net_ts = now_mono

            proc_count = len(psutil.pids())

            battery_info = None
            try:
                bat = psutil.sensors_battery()
                if bat is not None:
                    battery_info = {
                        "percent": round(float(bat.percent), 1),
                        "plugged_in": bool(bat.power_plugged),
                        "secs_left": int(bat.secsleft) if bat.secsleft and bat.secsleft > 0 else None,
                    }
            except Exception:
                battery_info = None

            vec = np.array(
                [[cpu_total, float(mem.percent), float(disk.percent), sent_kbps + recv_kbps, proc_count]],
                dtype=float,
            )
            raw_decision = float(self._anomaly_model.decision_function(vec)[0])
            anomaly_risk = float(np.clip(0.5 - raw_decision * 1.8, 0.0, 1.0))
            is_anomaly = bool(
                self._anomaly_model.predict(vec)[0] == -1
                or cpu_total >= 90.0
                or float(mem.percent) >= 92.0
                or float(disk.percent) >= 95.0
            )

            reasons: list[str] = []
            if cpu_total >= 80.0:
                reasons.append(f"High CPU saturation ({cpu_total:.1f}%)")
            if float(mem.percent) >= 85.0:
                reasons.append(f"Elevated RAM usage ({mem.percent:.1f}%)")
            if float(disk.percent) >= 90.0:
                reasons.append(f"Low disk headroom ({disk.percent:.1f}% used)")
            if is_anomaly and not reasons:
                reasons.append("Unusual multi-metric pattern detected by IsolationForest")

            health_score = round(
                max(
                    0.0,
                    100.0
                    - (cpu_total * 0.35)
                    - (max(0.0, float(mem.percent) - 40.0) * 0.45)
                    - (anomaly_risk * 18.0),
                ),
                1,
            )

            snapshot = {
                "timestamp": utc_now_iso(),
                "cpu_percent": round(cpu_total, 1),
                "cpu_per_core": [round(c, 1) for c in cpu_per_core],
                "cpu_count": len(cpu_per_core) or psutil.cpu_count() or 1,
                "memory_percent": round(float(mem.percent), 1),
                "memory_used_gb": round(mem.used / (1024**3), 2),
                "memory_total_gb": round(mem.total / (1024**3), 2),
                "disk_percent": round(float(disk.percent), 1),
                "disk_free_gb": round(disk.free / (1024**3), 2),
                "disk_total_gb": round(disk.total / (1024**3), 2),
                "net_sent_kbps": round(sent_kbps, 1),
                "net_recv_kbps": round(recv_kbps, 1),
                "process_count": proc_count,
                "battery": battery_info,
                "anomaly_score": round(anomaly_risk, 3),
                "is_anomaly": is_anomaly,
                "anomaly_reasons": reasons,
                "health_score": health_score,
            }
            self.history.append(snapshot)
            self._samples_since_fit += 1
            self._maybe_retrain_detector()

            if persist:
                self._save(snapshot)
            return snapshot

    @staticmethod
    def _save(snapshot: dict[str, Any]) -> None:
        with db.connect() as conn:
            conn.execute(
                """
                INSERT INTO telemetry_history (
                    cpu_percent, memory_percent, disk_percent,
                    net_sent_kbps, net_recv_kbps, process_count,
                    anomaly_score, is_anomaly, recorded_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    snapshot["cpu_percent"],
                    snapshot["memory_percent"],
                    snapshot["disk_percent"],
                    snapshot["net_sent_kbps"],
                    snapshot["net_recv_kbps"],
                    snapshot["process_count"],
                    snapshot["anomaly_score"],
                    1 if snapshot["is_anomaly"] else 0,
                    snapshot["timestamp"],
                ),
            )

    def forecast(self, steps: int = 6) -> dict[str, Any]:
        with self._lock:
            if len(self.history) < 2:
                snap = self.collect_snapshot()
                return {
                    "steps": steps,
                    "cpu_forecast": [snap["cpu_percent"]] * steps,
                    "memory_forecast": [snap["memory_percent"]] * steps,
                    "cpu_trend": "stable",
                    "memory_trend": "stable",
                    "model": "EMA + Ridge Regression",
                }

            recent = list(self.history)[-30:]
            y_cpu = np.array([r["cpu_percent"] for r in recent], dtype=float)
            y_mem = np.array([r["memory_percent"] for r in recent], dtype=float)
            x = np.arange(len(recent), dtype=float).reshape(-1, 1)

            cpu_model = Ridge(alpha=4.0).fit(x, y_cpu)
            mem_model = Ridge(alpha=4.0).fit(x, y_mem)

            future_x = np.arange(len(recent), len(recent) + steps, dtype=float).reshape(-1, 1)
            cpu_pred = np.clip(cpu_model.predict(future_x), 0.0, 100.0)
            mem_pred = np.clip(mem_model.predict(future_x), 0.0, 100.0)

            last_cpu = y_cpu[-1]
            last_mem = y_mem[-1]
            cpu_out = [
                round(float(np.clip(0.55 * p + 0.45 * last_cpu, 0.0, 100.0)), 1)
                for p in cpu_pred
            ]
            mem_out = [
                round(float(np.clip(0.55 * p + 0.45 * last_mem, 0.0, 100.0)), 1)
                for p in mem_pred
            ]

            cpu_slope = float(cpu_model.coef_[0])
            mem_slope = float(mem_model.coef_[0])
            return {
                "steps": steps,
                "cpu_forecast": cpu_out,
                "memory_forecast": mem_out,
                "cpu_trend": "rising" if cpu_slope > 0.6 else ("cooling" if cpu_slope < -0.6 else "stable"),
                "memory_trend": "rising" if mem_slope > 0.4 else ("freeing" if mem_slope < -0.4 else "stable"),
                "model": "Ridge Trend + Exponential Smoothing Blend",
            }

    def get_top_processes(self, limit: int = 18) -> list[dict[str, Any]]:
        """Busiest processes. Reading them all takes seconds, so requests close together share one result."""
        with self._procs_lock:
            if time.monotonic() - self._procs_ts > PROCESS_CACHE_SECONDS:
                if not self._procs:  # a program's load is measured between two readings: the first one is all 0%
                    self._read_processes()
                self._procs = self._read_processes()
                self._procs_ts = time.monotonic()
            return self._procs[:limit]

    def forget_processes(self) -> None:
        self._procs_ts = float("-inf")

    @staticmethod
    def _read_processes() -> list[dict[str, Any]]:
        procs: list[dict[str, Any]] = []
        total_memory = psutil.virtual_memory().total
        cores = psutil.cpu_count() or 1  # psutil counts 100% per core; Task Manager and this page count the whole PC
        # psutil's "status" is not read: on Windows it alone takes about 10 seconds for all processes
        for p in psutil.process_iter(["pid", "name", "cpu_percent", "memory_info"]):
            try:
                info = p.info
                cpu_val = float(info.get("cpu_percent") or 0.0) / cores
                rss = info["memory_info"].rss if info.get("memory_info") else 0
                mem_pct = rss / total_memory * 100.0
                mem_mb = round(rss / (1024**2), 1)
                name = info.get("name") or "unknown"
                if name.lower() in {"system idle process", "idle"}:
                    continue

                if cpu_val >= 10.0 and mem_pct >= 8.0:
                    ml_profile = "heavy-workload"
                elif cpu_val >= 4.0:
                    ml_profile = "compute-active"
                elif mem_pct >= 5.0 or mem_mb >= 400.0:
                    ml_profile = "memory-heavy"
                elif cpu_val >= 0.2:
                    ml_profile = "active"
                else:
                    ml_profile = "background"

                procs.append(
                    {
                        "pid": info["pid"],
                        "name": name,
                        "cpu_percent": round(cpu_val, 1),
                        "memory_percent": round(mem_pct, 2),
                        "memory_mb": mem_mb,
                        "status": "running",
                        "ml_profile": ml_profile,
                    }
                )
            except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
                continue

        procs.sort(key=lambda r: (r["cpu_percent"] * 2.0 + r["memory_percent"]), reverse=True)
        for item in procs[:60]:  # ten rows that all say "powershell.exe" are no help: name the script each one runs
            item["detail"] = TelemetryMLEngine._script_of(item["pid"]) if item["name"].lower() in SCRIPT_HOSTS else ""
        return procs

    @staticmethod
    def _script_of(pid: int) -> str:
        """Only the script's file name: the rest of a command line can hold passwords or keys."""
        try:
            found = SCRIPT_NAME.search(" ".join(psutil.Process(pid).cmdline()[1:]))
        except (psutil.Error, OSError):
            return ""
        return found.group(1) if found else ""

    def get_stats(self) -> dict[str, Any]:
        return {
            "model_type": "IsolationForest (Anomaly) + Ridge Regression (Forecaster)",
            "buffered_samples": len(self.history),
            "contamination": 0.07,
        }


telemetry_ml = TelemetryMLEngine()
