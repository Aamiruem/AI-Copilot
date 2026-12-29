# Skydive AI OS

An original, single-folder full-stack + AI/ML operating hub for **guarded Windows PC control**, **system automation**, **local semantic RAG memory**, and **ML-powered social media automation**.

All source files live directly inside this single `skydive` folder.

## Files Overview

- **AI/ML Engines**:
  - `intent_engine.py`: Word + char n-gram TF-IDF + Calibrated `LinearSVC` intent classifier with online retraining and entity extraction.
  - `telemetry_ml.py`: Live `psutil` hardware metrics, `IsolationForest` anomaly detector, and `Ridge` regression CPU/RAM forecaster.
  - `rag_engine.py`: Hybrid TF-IDF + `TruncatedSVD` (LSA) RAG search, `KMeans` topic clustering, and ML file categorizer.
  - `social_ml.py`: 11-feature `GradientBoostingRegressor` engagement predictor, 24-hour peak heatmap, and offline post synthesizer.
  - `llm_router.py`: Offline ML default with optional Ollama, Google Gemini, or OpenAI routing.
- **Backend Services & FastAPI API**:
  - `main.py`, `config.py`, `database.py`, `pc_control.py`, `social_service.py`, `scheduler.py`
  - `router_system.py`, `router_social.py`, `router_rag.py`, `router_workflows.py`, `router_assistant.py`
  - `test_skydive.py`, `requirements.txt`
- **Frontend React + TypeScript UI**:
  - `index.html`, `index.css`, `ui_main.tsx`, `App.tsx`, `api.ts`
  - `MissionControl.tsx`, `TelemetryChart.tsx`, `VoiceCopilot.tsx`, `PCAutomation.tsx`, `SocialStudio.tsx`, `NeuralMemory.tsx`, `AILabSettings.tsx`
  - `package.json`, `tsconfig.json`, `vite.config.ts`

## Inside Autopilot

Autopilot runs this app by itself and shows it on its SkyDive AI page, under the "Skydive OS" tab. Edits in this folder
are picked up within a few minutes. The installed app keeps its data in `%LOCALAPPDATA%\Autopilot\skydive-data`.

## Run it alone

```powershell
powershell -ExecutionPolicy Bypass -File .\start-skydive.ps1
```

This opens `http://127.0.0.1:8010`. Keep the window open while you use Skydive; press Ctrl+C or close it to stop.
Add `-Dev` for hot reload at `http://127.0.0.1:5190`. Ports 8000 and 5173 are left free for Autopilot.

## Safety

- The API has no login, so it only answers Skydive's own page on this PC. Do not expose it to a network.
- Only known read-only commands run without asking. Anything chained, redirected or unknown waits for your approval.
- Posts use the practice (simulation) connector until you add a real one.
