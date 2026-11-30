# Prompt: JARVIS EYES — camera vision, recognition, gestures and actions

Use this prompt to build, extend, or re-verify the JARVIS EYES module of Autopilot (React + Vite frontend,
FastAPI backend). The current implementation lives in `frontend/src/lib/vision/*`,
`frontend/src/views/jarvis/Eyes.jsx`, `frontend/src/views/jarvis/Jarvis.jsx` and
`backend/app/jarvis/vision.py`. Extend that code; do not start a parallel implementation.

---

You are working on JARVIS, the voice assistant inside Autopilot. Give JARVIS working eyes: it must see through
the camera, detect and identify what is in view, understand hand and body gestures, answer questions about the
scene, and carry out tasks when asked by voice, text or gesture. Everything must run live in the browser at
interactive speed and be verified in a real browser before you call it done.

## 1. Sources

- Default webcam, any connected camera (selectable, hot-plug aware), screen/window share, an uploaded image,
  and an http(s) IP-camera / MJPEG / video URL (CORS-permitting).
- Start, stop, switch, pause/resume, mirror (selfie view), resolution (640x480 / 720p / 1080p), FPS.
- Health: detect a frozen feed, a covered or dark lens, and a disconnected camera; auto-reconnect a camera.
- Clear, specific errors for: permission denied, no camera, camera in use by another app, CORS-blocked stream.

## 2. Perception (on-device, MediaPipe Tasks Vision, GPU with CPU fallback)

- **Objects:** 80 COCO classes (EfficientDet-Lite0 fast / Lite2 accurate), confidence threshold, max objects.
  Track objects across frames with stable anonymous IDs, motion (still / moving / approaching / leaving),
  position in plain words ("on the left", "in the centre, close to the camera"), enter/leave events.
- **Hands & gestures:** up to 2 hands, 21 landmarks each, handedness. Static gestures: open palm, fist,
  thumbs up/down, point up/left/right/down, victory, three/four fingers, I-love-you. Dynamic gestures: swipe
  left/right/up/down, wave, pinch, spread, open-close, circle. Pose-level: hand raised, both hands raised.
  Head: nod, shake.
- **Body:** up to 3 people, posture (standing / sitting / bending), facing direction, motion, activities.
- **Face (opt-in):** head direction, gaze, eyes open/closed, blink rate. Never identify people or infer
  emotion, health, age, gender or any other personal trait.
- **Text & codes:** OCR (Tesseract; English, Hindi) on a detected document/screen or the whole view, with
  light-on-dark text inverted automatically; QR scanning (jsQR).
- **Detailed description:** only on explicit request, send ONE still frame to a vision-language model (local
  Ollama moondream/llava first, cloud model otherwise). The frame is not stored.

## 3. Gesture → command engine

- A static gesture fires only after being held steady for `hold_ms` (default 600 ms) and then rests for
  `cooldown_ms` (default 1500 ms). It re-arms only after **no hand** shows it any more (another hand in view
  must not re-arm it). Raised-hand gestures re-arm only when the hands come down. A hand that is moving does
  not trigger static gestures.
- Every gesture maps to a user-editable command: listen, stop, confirm, cancel, select/track pointed object,
  describe scene, detailed AI description, read text, next/previous JARVIS tab, scroll up/down, zoom in/out,
  greet, snapshot, detection on/off, pause camera, volume up/down, open Command Center, or nothing.
- Consequential actions (opening links from a QR code, saving to the knowledge base, anything outward-facing)
  always wait for confirmation: 👍, "yes", or the Confirm button. 👎 / "no" cancels.
- Show a visible flash for every fired gesture ("✌ Victory → Next JARVIS tab") and log it.

## 4. Understanding and tasks (voice, text and gesture all go through the same brain)

- Voice/text: "open your eyes", "close your eyes", "look at my screen", "what do you see", "how many people",
  "is there a bus", "where is my phone", "what am I holding / pointing at", "track this", "stop tracking",
  "read this", "scan the QR code", "describe this in detail", "summarise / translate the text",
  "save it to my knowledge base", "open this" (after a QR link, with confirmation).
- Answer scene questions instantly on-device from the detectors; send the live scene summary (text only) as
  context to the language model for anything else.
- Alerts: rules for object appears/disappears, person enters, zone enter/exit (draw a zone on the video),
  gesture seen, activity seen, checklist item missing for 5 s, camera blocked/lost. Each rule can speak,
  show a toast, beep and/or send a browser notification.
- Snapshot (with or without overlays) and local recording save only to the user's downloads.

## 5. Interface

The Eyes tab: live canvas with boxes, labels, track IDs, hand and pose skeletons, pointing ray, zone; click an
object to track it; zoom; full screen. Side panels: Scene, Objects, Gestures (live classification + mapping
editor), Body & face, Text & QR, Alerts, Events, Vision settings. Live metrics: camera FPS, AI FPS, per-model
latency, resolution, camera status. Adaptive frame skipping keeps the loop responsive on slow machines. A
LIVE/PAUSED badge whenever the camera is on; the camera turns off when the user leaves JARVIS. Use the `jv-`
CSS prefix.

## 6. Privacy and safety boundaries

Frames are processed in the tab and never uploaded, except the single still frame of an explicit "describe in
detail". No face recognition or identity, no emotion/trait inference, no hidden recording, events are kept for
the session only.

## 7. Definition of done — test, debug, deploy

1. `npm run format:check`, `npm test`, `npm run build` (frontend) and `ruff check app tests`, `pytest -q`
   (backend) all pass — CI runs exactly these and blocks the Render deploy on failure.
2. Unit tests cover the gesture engine (hold, cooldown, re-arm, moving hand, swipe, wave, open-close, raised
   hands held with a visible hand firing once), tracker, scene answers and alerts.
3. Real-browser end-to-end test against the production build (`vite preview`) with headless Chrome and a fake
   camera (`--use-fake-device-for-media-stream --use-file-for-fake-video-capture=<file>.mjpeg`):
   - a street scene: models load, bus and person are detected, tracked and placed; "what do you see",
     "how many people", "is there a bus" are answered correctly in the Console;
   - a held victory sign switches the JARVIS tab by itself, exactly once;
   - still images of thumbs up, pointing up, victory and fist are classified correctly;
   - OCR reads clean dark-on-light and light-on-dark text with high confidence;
   - no console errors and no failed requests. Look at a screenshot of the overlay.
4. Deploy: backend on Render (`render.yaml`), frontend on Vercel with Root Directory `frontend` and
   `VITE_API_BASE` set to the backend URL; add the Vercel domain to the backend's `CORS_ORIGINS`. Then open
   the live site, sign in, open JARVIS → Eyes, allow the camera and repeat the checks above on the live URL.
