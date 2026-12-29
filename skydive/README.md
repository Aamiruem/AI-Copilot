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

## Quick Start

### Single-Command Production Mode (serves API + built UI at `http://127.0.0.1:8000`)
```powershell
python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

### Development Mode (Hot Reload)
Run `.\start-skydive.ps1` (or run `uvicorn main:app --reload` and `npm run dev` in this folder), then open `http://127.0.0.1:5173`.
