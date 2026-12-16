# NEXORA AI

NEXORA is an additive creative-studio area in the existing application. It builds on the current React, FastAPI,
SQLAlchemy, authentication, and FFmpeg foundations; it does not replace the existing Creator Studio or social tools.
The three supplied references inform the original interface: a media-bin/preview/inspector workspace, a multitrack
timeline, and a storyboard-oriented generative workspace. The screenshots are design references, not embedded UI.

## Architecture

```text
React app
  NEXORA Studio
    Projects and media bin
    Timeline and clip inspector
    Preview player
    AI creative assistant (provider-backed, phased)
        |
        | authenticated REST / short-lived signed media URLs
        v
FastAPI
  /api/nexora                 projects, assets, timeline
  /api/nexora/render          durable export jobs (roadmap)
  /api/nexora/ai              plans and provider adapters (roadmap)
  existing /api/creator       scripts, voiceover, generated-card videos
        |
        +-- SQLAlchemy: project, asset, edit state, job metadata
        +-- workspace storage: source and rendered media
        +-- FFmpeg: probe, preview proxies, and export
        +-- provider adapters: text, image, video, speech, social (opt-in)
```

The database stores ownership and editable metadata; large binary media stays in per-user workspace storage. Every
project and asset request is authenticated and tenant-scoped. Media streams use short-lived, asset-specific signed
URLs so the browser can seek without placing a long-lived account token in a media URL. Uploads are streamed to disk,
size-limited, probed with FFmpeg, and restricted to supported audio/video formats.

## Data model

| Entity | Important fields | Purpose |
| --- | --- | --- |
| `NexoraProject` | `id`, `user_id`, `title`, `aspect_ratio`, `timeline`, timestamps | One isolated creative project and its editable timeline document. |
| `NexoraAsset` | `id`, `project_id`, `user_id`, safe storage name, original name, MIME type, size, kind, duration, dimensions | Imported media and verified probe metadata. |
| `NexoraRenderJob` (planned) | project, timeline revision, status, progress, output, error, timestamps | Durable queued exports, retries, cancellation, and history. |
| `NexoraAgentRun` (planned) | project, request, plan, approval, provider/model, result | Auditable AI suggestions; edits require user approval before they alter the timeline. |

Timeline v1 is a versioned JSON document: frame rate and named tracks, each with clip IDs, asset IDs, source in/out
points, and timeline positions. The API validates asset ownership, media kind, finite non-negative times, and clip
bounds before saving. Later schema changes should migrate timeline versions instead of silently reinterpreting edits.

## Repository layout

```text
frontend/src/views/nexora/
  NexoraStudio.jsx       project list, media bin, preview, timeline, inspector
  nexora.css             responsive editor workspace
backend/app/api/nexora.py
backend/app/models.py    NexoraProject and NexoraAsset
backend/migrations/versions/0036_nexora_projects.py
backend/tests/test_nexora.py
docs/NEXORA-ARCHITECTURE.md
```

Planned additions as the platform grows: `backend/app/nexora/render.py` and `jobs.py` for FFmpeg exports; `providers/`
for independently configurable AI services; `ai/` for proposal generation, policy checks, and approval; and
`social/` adapters that reuse existing OAuth integrations and always require confirmation to publish.

## Delivery roadmap

1. **Editor foundation (implemented in this slice):** authenticated projects; streamed, validated uploads; FFmpeg
   media probing; persisted multitrack clip state; trim, split, reorder, remove, autosave, and source preview.
2. **Real editing and exports:** frame-accurate timeline playback, proxy generation, transitions, audio mixing,
   subtitles, thumbnails, and queued/cancellable FFmpeg exports with durable progress and retry.
3. **Content and AI proposals:** script/storyboard generation and natural-language edit proposals using the existing
   model-provider configuration. Suggestions remain previews until explicitly applied.
4. **Media generation:** modular image, video, and speech providers. Each integration documents its credentials,
   cost, licensing, availability, and supported output; unsupported providers remain clearly unavailable.
5. **Production workflow:** resumable object-storage uploads, quotas, worker queue, observability, backups, and
   deployment profiles. Social scheduling reuses official APIs and the existing approval gate.

The current slice does not claim to implement full multitrack playback/rendering, generated video, voice cloning,
computer-vision effects, or social publishing inside NEXORA. Those require subsequent processing and provider
integrations. Existing Creator Studio features remain available independently.

## Runtime requirements and security

- The backend needs FFmpeg (the existing `imageio-ffmpeg` dependency provides a bundled executable) to validate
  uploads and report duration/streams. `NEXORA_MAX_UPLOAD_MB` controls the per-file limit (default 1024 MB).
  Video generation and advanced ML features require separately configured providers or GPU resources.
- Source media is stored under the configured workspace directory, not in the database. Production deployments
  should mount durable, access-controlled storage and provision disk quotas/backups.
- API keys stay server-side in environment configuration. AI and publishing operations must be auditable, rate/
  usage-limited, and approval-gated.
- Social publishing is never implicit. Account authorization and a per-publication user confirmation are required.
