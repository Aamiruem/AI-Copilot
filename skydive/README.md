# Skydive AI OS

An original, single-folder full-stack + AI/ML operating hub for **guarded Windows PC control**, **system automation**, **local semantic RAG memory**, and **ML-powered social media automation**.

All source files live directly inside this single `skydive` folder.

## Files Overview

- **AI/ML Engines**:
  - `intent_engine.py`: Word + char n-gram TF-IDF + Calibrated `LinearSVC` intent classifier with online retraining and entity extraction.
  - `telemetry_ml.py`: Live `psutil` hardware metrics, `IsolationForest` anomaly detector, and `Ridge` regression CPU/RAM forecaster.
  - `rag_engine.py`: Hybrid TF-IDF + `TruncatedSVD` (LSA) RAG search, `KMeans` topic clustering, and ML file categorizer.
  - `social_ml.py`: writing-checklist score, usual busy hours, and fill-in post templates. The score is not measured from real posts.
  - `llm_router.py`: Offline ML default with optional Ollama, Google Gemini, or OpenAI routing.
- **Backend Services & FastAPI API**:
  - `main.py`, `config.py`, `database.py`, `pc_control.py`, `social_service.py`, `scheduler.py`
  - `router_system.py`, `router_social.py`, `router_rag.py`, `router_workflows.py`, `router_assistant.py`
  - `test_skydive.py`, `requirements.txt`
- **Frontend React + TypeScript UI**:
  - `index.html`, `index.css`, `ui_main.tsx`, `App.tsx`, `api.ts`, `ui.tsx` (dialog, notices), `bridge.ts` (link to Autopilot)
  - `MissionControl.tsx`, `TelemetryChart.tsx`, `VoiceCopilot.tsx`, `PCAutomation.tsx`, `SocialStudio.tsx`, `NeuralMemory.tsx`, `AILabSettings.tsx`
  - `package.json`, `tsconfig.json`, `vite.config.ts`

## Inside Autopilot

Autopilot runs this app by itself and shows it on its SkyDive AI page, under the "Skydive OS" tab. Edits in this folder
are picked up within a few minutes. The installed app keeps its data in `%LOCALAPPDATA%\Autopilot\skydive-data`.

Inside Autopilot, Skydive uses the signed-in account for two things (`bridge.ts` here,
`frontend/src/views/skydive/skydiveBridge.js` there):

- **Real posting** to the accounts connected in Autopilot. Autopilot shows its own dialog before anything is published.
- **AI answers and post writing**, when no AI is connected in Skydive itself.

## Run it alone

```powershell
powershell -ExecutionPolicy Bypass -File .\start-skydive.ps1
```

This opens `http://127.0.0.1:8010`. Keep the window open while you use Skydive; press Ctrl+C or close it to stop.
Add `-Dev` for hot reload at `http://127.0.0.1:5190`. Ports 8000 and 5173 are left free for Autopilot.

## Safety

- The API has no login, so it only answers Skydive's own page on this PC. Do not expose it to a network.
- Only known read-only commands run without asking. Anything chained, redirected or unknown waits for your approval.
- Opened alone, Skydive can post to Discord, Slack and other webhooks. "Practice" sends nothing and is never shown as sent.
- A post is sent at most once. If a send fails or its result is unknown, it waits for you.
- The file organizer only works in folders of loose files, never in system, program or code project folders, and can be undone.
- Automations can only run read-only commands.
