"""Videos for social media: write a script, render it, edit an uploaded clip, and the daily video run.

A video is a SocialMedia row of kind "video". While it is being made its `spec` carries the job state:
  draft -> rendering -> ready | failed        (the last working file is kept when a new render fails)
- AI videos are a list of scenes (a headline, what the voice says, optionally a picture or clip from the library).
  Every scene is voiced on its own, so pictures and captions follow the real length of the voice.
- Uploads are always converted to MP4 (H.264 + AAC), which every platform accepts. The original is kept, so each edit
  starts from it and quality is not lost edit after edit.
- A video used by an approved, scheduled or published post is locked: what was approved is what gets published.
"""
from __future__ import annotations

import asyncio
import logging
import re
import secrets
import shutil
import subprocess
import tempfile
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from pathlib import Path

from PIL import Image, ImageDraw
from sqlalchemy.orm import Session

from ..config import settings
from ..creator import media as ff
from ..creator import studio
from ..db import SessionLocal
from ..models import SocialAccount, SocialMedia, SocialPost, dumps, loads
from ..services.events import bus
from ..services.notifications import notify
from . import graphics, rules, service
from .service import SocialError, activity

log = logging.getLogger("copilot.social.video")

FORMATS = {"vertical": (1080, 1920, "Vertical 9:16", "Reels, Shorts, Threads"),
           "square": (1080, 1080, "Square 1:1", "Facebook, LinkedIn, X"),
           "wide": (1920, 1080, "Wide 16:9", "YouTube, X, LinkedIn")}
LANGUAGES = {"en": "English", "hi": "Hindi", "hinglish": "Hinglish"}
VOICES = {"en": {"female": "en-IN-NeerjaNeural", "male": "en-IN-PrabhatNeural"},
          "hi": {"female": "hi-IN-SwaraNeural", "male": "hi-IN-MadhurNeural"},
          "hinglish": {"female": "en-IN-NeerjaNeural", "male": "en-IN-PrabhatNeural"}}
VOICE_LABELS = {"female": "Female voice", "male": "Male voice", "none": "No voice, captions only"}
FPS = 30
MAX_SCENES = 14
MAX_SCRIPT_CHARS = 6000
MAX_UPLOAD_SECONDS = 15 * 60
VIDEO_EXTENSIONS = {".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"}
LOCKED = {"approved", "scheduled", "publishing", "pending", "success", "verification_required"}
SCENE_PAUSE = 0.35  # seconds of quiet after each scene

_tasks: dict[str, asyncio.Task] = {}
_sems: dict[int, asyncio.Semaphore] = {}


def _sem() -> asyncio.Semaphore:  # one render at a time: encoding uses every CPU core it gets
    return _sems.setdefault(id(asyncio.get_running_loop()), asyncio.Semaphore(1))


def is_running(media_id: str) -> bool:
    t = _tasks.get(media_id)
    return bool(t and not t.done())


# ===================================================================== rows and state
def _spec(m: SocialMedia) -> dict:
    return loads(m.spec, {}) or {}


def _set(db: Session, m: SocialMedia, **values) -> None:
    m.spec = dumps({**_spec(m), **values})
    db.commit()
    bus.publish(m.user_id, {"type": "social", "data": {"event": "video.progress", "media_id": m.id}})


def used_by(db: Session, m: SocialMedia) -> int:
    return db.query(SocialPost).filter(SocialPost.media_id == m.id, SocialPost.status.in_(LOCKED)).count()


def video_dict(db: Session, m: SocialMedia) -> dict:
    spec = _spec(m)
    if spec.get("state") == "rendering" and not is_running(m.id):
        _set(db, m, state="failed", error="Interrupted: the server restarted while this video was being made. "
                                          "Start it again.")
        spec = _spec(m)
    out = service.media_dict(m)
    out.pop("spec", None)
    out.update({"state": spec.get("state", "ready"), "step": spec.get("step", ""), "percent": spec.get("percent", 0),
                "error": spec.get("error", ""), "origin": spec.get("origin", "ai"), "topic": spec.get("topic", ""),
                "format": spec.get("format", "vertical"), "language": spec.get("language", "en"),
                "voice": spec.get("voice", "female"), "captions": spec.get("captions", True),
                "scenes": spec.get("scenes", []), "edit": spec.get("edit", {}),
                "source_seconds": spec.get("source_seconds"), "has_audio": spec.get("has_audio", True),
                "locked": used_by(db, m) > 0})
    return out


def new_row(db: Session, user_id: str, title: str, spec: dict) -> SocialMedia:
    m = SocialMedia(user_id=user_id, kind="video", title=(title or "Untitled video")[:200], template="video",
                    size=spec.get("format", "vertical"), width=0, height=0, files="[]", alt_text="",
                    spec=dumps({"state": "draft", "percent": 0, **spec}), public_token=secrets.token_urlsafe(24),
                    bytes=0)
    db.add(m)
    db.commit()
    return m


def _start(db: Session, m: SocialMedia, work: Callable[[Session, SocialMedia], Awaitable[None]], step: str) -> None:
    """Run `work` in the background with its own database session; the row's state always says how it ended."""
    if is_running(m.id):
        raise SocialError("This video is already being made.")
    if used_by(db, m):
        raise SocialError("This video is used by an approved, scheduled or published post, so it can no longer be "
                          "changed. Make a copy, or unschedule and reject the post first.")
    if not ff.ffmpeg_exe():
        raise SocialError("FFmpeg is not available on this server (pip install imageio-ffmpeg).")
    media_id = m.id

    async def run() -> None:
        with SessionLocal() as s:
            row = s.get(SocialMedia, media_id)
            try:
                async with _sem():
                    await work(s, row)
                _set(s, row, state="ready", step="", percent=100, error="")
                activity(s, row.user_id, "video.ready", row.title)
            except asyncio.CancelledError:
                s.rollback()
                _set(s, row, state="failed", error="Stopped.")
                raise
            except Exception as exc:  # noqa: BLE001 - shown on the video, full trace in the server log
                s.rollback()
                known = isinstance(exc, (SocialError, studio.CreatorError))
                if not known:
                    log.exception("video job failed")
                message = str(exc) if known else f"Unexpected error: {type(exc).__name__}: {exc}"
                _set(s, row, state="failed", error=message[:600])
                activity(s, row.user_id, "video.failed", f"{row.title}: {message}", level="error")
                notify(s, row.user_id, "social.failed", f"Video not made: {row.title}"[:200], message[:500],
                       link="social-video")

    task = asyncio.get_running_loop().create_task(run())
    _tasks[media_id] = task
    task.add_done_callback(lambda t: _tasks.pop(media_id, None) if _tasks.get(media_id) is t else None)
    _set(db, m, state="rendering", step=step, percent=1, error="")


def stop(m: SocialMedia) -> None:
    task = _tasks.get(m.id)
    if not task or task.done():
        raise SocialError("This video is not being made right now.")
    task.cancel()


# ===================================================================== script
def clean_scenes(raw: list) -> list[dict]:
    out = []
    for s in (raw or [])[:MAX_SCENES]:
        if not isinstance(s, dict):
            continue
        scene = {"headline": " ".join(str(s.get("headline") or "").split())[:90],
                 "say": " ".join(str(s.get("say") or "").split())[:900],
                 "media_id": str(s.get("media_id") or "")[:36]}
        if scene["headline"] or scene["say"]:
            out.append(scene)
    return out


def script_text(spec: dict) -> str:
    return "\n".join(f"{s.get('headline', '')}\n{s.get('say', '')}" for s in spec.get("scenes") or [])


async def write_script(db: Session, user_id: str, topic: str, *, language: str = "en", seconds: int = 35,
                       notes: str = "") -> dict:
    """{title, scenes} for a short video, from the brand facts only. Returned for editing; nothing is saved."""
    from .content import GENERIC, _brand_block, _json

    topic = topic.strip()
    if not topic:
        raise SocialError("Enter a topic for the video.")
    language = language if language in LANGUAGES else "en"
    seconds = max(15, min(int(seconds), 180))
    provider = service._llm()
    if not provider.available:
        raise SocialError("Writing a script needs a language model: connect one in AI Models, or write the scenes "
                          "yourself.")
    brand = service.brand_dict(service.get_brand(db, user_id))
    words, count = round(seconds * 2.3), max(4, min(round(seconds / 7), MAX_SCENES))
    prompt = (
        "You write scripts for short social media videos. Write ONE video.\n"
        f"TOPIC: {topic}\nNOTES FROM THE OWNER: {notes or '(none)'}\n"
        f"LENGTH: about {seconds} seconds spoken: {words} words in total over {count} scenes.\n"
        f"LANGUAGE: {studio.LANG_RULES[language]}\n\n"
        "Rules:\n1. The first scene is a hook that makes a viewer stop: a concrete question, mistake or result. No "
        "greeting and no 'in this video'.\n2. One idea per scene, short spoken sentences, concrete examples.\n"
        "3. The last scene is a short takeaway and an invitation to follow or comment.\n"
        "4. Use ONLY facts from BRAND. Never invent clients, numbers, statistics, testimonials or achievements. No "
        "prices, guarantees, breaking news, politics or religion.\n"
        f"5. Avoid phrases such as {GENERIC}.\n6. No emojis, hashtags, links or stage directions in the script.\n\n"
        f"BRAND\n{_brand_block(brand)}\n\n"
        'Return JSON only: {"title": str (<=70 chars), "scenes": [{"headline": str (2-7 words shown on screen), '
        '"say": str (what the voice says)}]}')
    try:
        reply = await provider.complete([{"role": "user", "content": prompt}])
    except Exception as exc:  # noqa: BLE001
        raise SocialError(f"The language model failed: {exc}") from exc
    data = _json(reply.content or "")
    scenes = clean_scenes(data.get("scenes"))
    if not scenes:
        raise SocialError("The model returned an empty script. Try again.")
    return {"title": str(data.get("title") or topic)[:90], "scenes": scenes, "language": language}


# ===================================================================== rendering
def _ffmpeg(args: list[str], cwd: Path, timeout: int = ff.RENDER_TIMEOUT) -> None:
    exe = ff.ffmpeg_exe()
    try:
        res = ff._run([exe, "-y", "-hide_banner", "-loglevel", "error", *args], str(cwd), timeout)
    except subprocess.TimeoutExpired as exc:
        raise SocialError("Making the video took longer than 15 minutes and was stopped. Use a shorter one.") from exc
    if res.returncode != 0:
        tail = [ln for ln in (res.stderr or "").strip().splitlines() if ln.strip()][-1:] or [
            f"it stopped with code {res.returncode & 0xFFFFFFFF:#x}"]
        raise SocialError(f"FFmpeg could not make the video: {tail[0][:300]}")


ENCODE = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-r", str(FPS)]


def caption_chunks(cues: list[tuple[float, float, str]], size: int = 5) -> list[tuple[float, float, str]]:
    """Sentences with timings -> short captions; each gets its share of the sentence's time by length."""
    out = []
    for start, dur, text in cues:
        words = text.split()
        parts = [" ".join(words[i:i + size]) for i in range(0, len(words), size)]
        if len(parts) > 1 and len(parts[-1].split()) == 1:  # never leave one word alone
            last = parts.pop()
            parts[-1] = f"{parts[-1]} {last}"
        total, t = sum(len(p) for p in parts) or 1, start
        for p in parts:
            d = dur * len(p) / total
            out.append((t, d, p))
            t += d
    return out


def _headline_layer(w: int, h: int, scene: dict, brand: dict, colors: dict) -> Image.Image:
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    text = scene.get("headline") or ""
    if not text:
        return img
    draw = ImageDraw.Draw(img)
    m = min(w, h)
    pad = int(m * 0.08)
    font, lines, size = graphics._fit(draw, text, w - pad * 2, int(h * 0.3), int(m * 0.115), int(m * 0.045))
    block = round(size * 1.18) * len(lines)
    y = int(h * 0.40 - block / 2)
    secondary = graphics._hex(colors.get("secondary"), graphics.DEFAULT_COLORS["secondary"])
    draw.rounded_rectangle((pad, y - int(size * 0.5), pad + int(m * 0.13), y - int(size * 0.5) + max(8, m // 110)),
                           radius=5, fill=(*secondary, 255))
    for ln in lines:
        draw.text((pad, y), ln, font=font, fill=(255, 255, 255, 255), stroke_width=max(2, size // 22),
                  stroke_fill=(5, 8, 20, 170))
        y += round(size * 1.18)
    return img


def _caption_strip(w: int, sh: int, text: str, m: int) -> Image.Image:
    img = Image.new("RGBA", (w, sh), (0, 0, 0, 0))
    if not text:
        return img
    draw = ImageDraw.Draw(img)
    font, lines, size = graphics._fit(draw, text, int(w * 0.8), int(sh * 0.8), int(m * 0.058), int(m * 0.034))
    line_h = round(size * 1.25)
    block = line_h * len(lines)
    width = max(draw.textlength(ln, font=font) for ln in lines)
    px, py = int(size * 0.7), int(size * 0.4)
    top = (sh - block) // 2
    draw.rounded_rectangle(((w - width) / 2 - px, top - py, (w + width) / 2 + px, top + block + py),
                           radius=int(size * 0.55), fill=(5, 8, 20, 205))
    for i, ln in enumerate(lines):
        draw.text((w / 2, top + i * line_h + line_h / 2), ln, font=font, fill=(255, 255, 255, 255), anchor="mm")
    return img


def _save_cropped(img: Image.Image, path: Path) -> tuple[int, int]:
    """Save only the part that is drawn (on even pixels, as video needs); returns where it goes."""
    box = img.getbbox() or (0, 0, 2, 2)
    x, y = box[0] // 2 * 2, box[1] // 2 * 2
    img.crop((x, y, box[2] + (box[2] - x) % 2, box[3] + (box[3] - y) % 2)).save(path, compress_level=1)
    return x, y


def _picture_background(path: Path, w: int, h: int) -> Image.Image:
    with Image.open(path) as im:
        img = im.convert("RGB")
    scale = max(w / img.width, h / img.height)
    img = img.resize((max(w, round(img.width * scale)), max(h, round(img.height * scale))), Image.LANCZOS)
    left, top = (img.width - w) // 2, (img.height - h) // 2
    return img.crop((left, top, left + w, top + h))


def _shade(w: int, h: int) -> Image.Image:
    """A dark veil over pictures and clips, so white text stays readable on anything."""
    ramp = Image.linear_gradient("L").resize((w, h)).point(lambda v: 95 + int(v * 0.4))
    veil = Image.new("RGBA", (w, h), (5, 8, 20, 255))
    veil.putalpha(ramp)
    return veil


def _scene_media(db: Session, user_id: str, media_id: str) -> tuple[str, Path] | None:
    m = db.get(SocialMedia, media_id) if media_id else None
    if m is None or m.user_id != user_id:
        return None
    clip = service.video_file(m)
    if clip and clip.is_file():
        return "clip", clip
    slides, _ = service.media_paths(m)
    return ("picture", slides[0]) if slides and slides[0].is_file() else None


async def _scene_voice(scene: dict, voice: str, folder: Path, i: int) -> tuple[Path | None, list, float]:
    text = studio.speech_text(scene["say"])
    if not text or not voice:
        words = len(f"{scene['say'] or scene['headline']}".split())
        secs = max(2.5, words / 2.6)
        return None, [(0.0, secs, scene["say"])] if scene["say"] else [], secs
    for attempt in (1, 2, 3):
        try:
            audio, cues = await studio._tts(text, voice, "+4%", "+0Hz")
            if audio:
                break
        except Exception as exc:  # noqa: BLE001 - the online voice service failed
            if attempt == 3:
                raise SocialError(f"The voice service failed: {exc}. Try again, or choose 'No voice'.") from exc
        await asyncio.sleep(attempt)
    else:
        raise SocialError("The voice service returned no audio. Try again, or choose 'No voice'.")
    path = folder / f"voice{i:02d}.mp3"
    path.write_bytes(audio)
    measured = (await asyncio.to_thread(ff.probe, ff.ffmpeg_exe(), path))["seconds"]
    secs = measured or max((s + d for s, d, _ in cues), default=0)
    if not secs:
        raise SocialError("The voice service returned audio that cannot be played. Try again.")
    return path, cues or [(0.0, secs, text)], secs


def _render_scene(tmp: Path, i: int, total: int, scene: dict, source: tuple[str, Path] | None, cues: list, secs: float,
                  size: tuple[int, int], brand: dict, captions: bool) -> None:
    w, h = size
    m = min(w, h)
    colors = {**graphics.DEFAULT_COLORS, **{k: v for k, v in (brand.get("colors") or {}).items() if v}}
    # 1. fixed frame: brand mark and progress bar. 2. headline (slides in). 3. captions strip (changes with the voice).
    # Overlays are cropped to what they cover, and every still is decoded once and looped: a full-size PNG decoded
    # again for each frame makes rendering many times slower.
    frame = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(frame)
    pad = int(m * 0.08)
    graphics._badge(draw, frame, pad, pad + (int(h * 0.04) if h > w else 0), int(m * 0.075), brand,
                    {**colors, "text": "#FFFFFF"} if source else colors)
    gap, bar = int(m * 0.012), max(6, m // 150)
    seg = (w - pad * 2 - gap * (total - 1)) / total
    accent = graphics._hex(colors.get("secondary"), graphics.DEFAULT_COLORS["secondary"])
    for k in range(total):
        x = pad + k * (seg + gap)
        draw.rounded_rectangle((x, pad * 0.45, x + seg, pad * 0.45 + bar), radius=bar // 2,
                               fill=(*accent, 255) if k <= i else (255, 255, 255, 70))
    n = f"{i:02d}"
    fx, fy = _save_cropped(frame, tmp / f"frame{n}.png")
    hx, hy = _save_cropped(_headline_layer(w, h, scene, brand, colors), tmp / f"head{n}.png")
    strip_h = int(m * 0.24)
    strip_y = int(h * (0.66 if h > w else 0.72))
    timeline, t = [], 0.0
    for j, (start, dur, text) in enumerate(caption_chunks(cues) if captions else []):
        start = max(start, t)
        end = min(secs, start + dur)
        if end - start < 0.05:
            continue
        if start - t > 0.02:
            timeline.append(("blank.png", start - t))
        name = f"cap{n}-{j:03d}.png"
        _caption_strip(w, strip_h, text, m).save(tmp / name)
        timeline.append((name, end - start))
        t = end
    if secs - t > 0.02 or not timeline:
        timeline.append(("blank.png", max(0.05, secs - t)))
    _caption_strip(w, strip_h, "", m).save(tmp / "blank.png")
    lines = [ln for name, d in timeline for ln in (f"file '{name}'", f"duration {d:.3f}")]
    (tmp / f"caps{n}.txt").write_text("\n".join([*lines, f"file '{timeline[-1][0]}'"]) + "\n", encoding="utf-8")

    still = f"loop=loop=-1:size=1:start=0,setpts=N/{FPS}/TB"
    args = ["-stream_loop", "-1", "-i", str(source[1])] if source and source[0] == "clip" else ["-i", f"back{n}.png"]
    args += ["-i", f"frame{n}.png", "-i", f"head{n}.png", "-f", "concat", "-safe", "0", "-i", f"caps{n}.txt"]
    if source and source[0] == "clip":
        _shade(w, h).save(tmp / "shade.png", compress_level=1)
        args += ["-i", "shade.png"]
        back = (f"[0:v]scale={w}:{h}:force_original_aspect_ratio=increase:flags=bilinear,crop={w}:{h},setsar=1,"
                f"fps={FPS}[raw];[4:v]format=yuva420p,{still}[sh];[raw][sh]overlay=0:0[bg]")
    else:
        if source:
            img = _picture_background(source[1], w, h).convert("RGBA")
            img.alpha_composite(_shade(w, h))
        else:
            img = graphics._background(w, h, colors)
        img.convert("RGB").save(tmp / f"back{n}.png", compress_level=1)
        if i % 2 == 0:  # slow push in. Never a push out: FFmpeg's scale filter crashes when its output shrinks
            zw, zh = (f"2*trunc({side}*(1+0.07*t/{secs:.3f})/2)" for side in (w, h))
            move = (f"{still},scale=w='{zw}':h='{zh}':eval=frame:flags=bilinear,"
                    f"crop={w}:{h}:x='({zw}-{w})/2':y='({zh}-{h})/2'")
        else:  # slow drift across a slightly larger picture
            zw, zh = 2 * round(w * 0.525), 2 * round(h * 0.525)
            move = (f"scale={zw}:{zh}:flags=bicubic,{still},"
                    f"crop={w}:{h}:x='{zw - w}*t/{secs:.3f}':y='{zh - h}*(1-t/{secs:.3f})'")
        back = f"[0:v]format=yuv420p,{move},setsar=1[bg]"
    graph = (f"{back};[1:v]format=yuva420p,{still}[fr];[bg][fr]overlay={fx}:{fy}[a];"
             f"[2:v]format=yuva420p,{still},fade=t=in:st=0:d=0.35:alpha=1[hd];"
             f"[a][hd]overlay=x={hx}:y='{hy}+if(lt(t,0.35),{int(h * 0.02)}*(1-t/0.35),0)'[b];"
             f"[b][3:v]overlay=0:{strip_y}:eof_action=repeat,format=yuv420p[v]")
    _ffmpeg([*args, "-filter_complex", graph, "-map", "[v]", "-an", "-t", f"{secs:.3f}", *ENCODE, f"scene{n}.mp4"], tmp)


def _join(tmp: Path, voices: list[Path | None], lengths: list[float], out: str) -> None:
    (tmp / "scenes.txt").write_text("".join(f"file 'scene{i:02d}.mp4'\n" for i in range(len(lengths))),
                                    encoding="utf-8")
    args, graph = ["-f", "concat", "-safe", "0", "-i", "scenes.txt"], []
    for i, (v, secs) in enumerate(zip(voices, lengths, strict=True), 1):
        args += ["-i", v.name] if v else ["-f", "lavfi", "-t", f"{secs:.3f}", "-i", "anullsrc=r=48000:cl=mono"]
        graph.append(f"[{i}:a]aresample=48000,aformat=channel_layouts=mono,apad,atrim=0:{secs:.3f},"
                     f"asetpts=PTS-STARTPTS[a{i}]")
    names = "".join(f"[a{i}]" for i in range(1, len(voices) + 1))
    level = "loudnorm=I=-15:TP=-1.5:LRA=11,aresample=48000" if any(voices) else "anull"
    graph.append(f"{names}concat=n={len(voices)}:v=0:a=1,{level}[a]")
    _ffmpeg([*args, "-filter_complex", ";".join(graph), "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac",
             "-b:a", "160k", "-t", f"{sum(lengths):.3f}", "-movflags", "+faststart", out], tmp)


def _finish(db: Session, m: SocialMedia, made: Path, expect: tuple[int, int] | None, seconds: float | None) -> None:
    """Check the finished file, take a cover frame and swap it in. The old file goes only after the new one is good."""
    exe = ff.ffmpeg_exe()
    info = ff.probe(exe, made)
    problems = []
    if not info["video"] or not info["seconds"]:
        problems.append("no playable picture")
    if expect and (info["width"], info["height"]) != expect:
        problems.append(f"size {info['width']}x{info['height']} instead of {expect[0]}x{expect[1]}")
    if seconds and info["seconds"] and abs(info["seconds"] - seconds) > 1.5:
        problems.append(f"length {info['seconds']} s instead of {seconds:.1f} s")
    if problems:
        raise SocialError("The finished video failed its check: " + "; ".join(problems) + ".")
    at = min(1.0, info["seconds"] / 2)
    _ffmpeg(["-ss", f"{at:.2f}", "-i", made.name, "-frames:v", "1", "cover.png"], made.parent)
    folder, rev = service.media_dir(m.user_id), secrets.token_hex(4)
    names = [f"{m.public_token}-{rev}.png", f"{m.public_token}-{rev}.mp4"]
    shutil.move(str(made.parent / "cover.png"), folder / names[0])
    shutil.move(str(made), folder / names[1])
    old = loads(m.files, [])
    m.files, m.width, m.height = dumps(names), info["width"], info["height"]
    m.bytes = (folder / names[1]).stat().st_size
    m.spec = dumps({**_spec(m), "seconds": info["seconds"], "rev": rev})
    db.commit()
    for name in old:
        (folder / name).unlink(missing_ok=True)


async def _render_script(db: Session, m: SocialMedia) -> None:
    spec = _spec(m)
    scenes = clean_scenes(spec.get("scenes"))
    if not scenes:
        raise SocialError("Add at least one scene.")
    w, h, *_ = FORMATS[spec["format"]]
    voice = VOICES[spec["language"]].get(spec["voice"], "")
    brand = service.brand_dict(service.get_brand(db, m.user_id))
    sources = [_scene_media(db, m.user_id, s["media_id"]) for s in scenes]
    tmp = Path(tempfile.mkdtemp(prefix="video-", dir=service.media_dir(m.user_id)))
    try:
        _set(db, m, step="Recording the voice" if voice else "Timing the scenes", percent=8)
        gate = asyncio.Semaphore(3)

        async def one(i: int, s: dict):
            async with gate:
                return await _scene_voice(s, voice, tmp, i)

        spoken = await asyncio.gather(*(one(i, s) for i, s in enumerate(scenes)))
        lengths = [round(secs + SCENE_PAUSE, 3) for _, _, secs in spoken]
        for i, scene in enumerate(scenes):
            _set(db, m, step=f"Drawing scene {i + 1} of {len(scenes)}", percent=20 + round(65 * i / len(scenes)))
            await asyncio.to_thread(_render_scene, tmp, i, len(scenes), scene, sources[i], spoken[i][1], lengths[i],
                                    (w, h), brand, bool(spec.get("captions", True)))
        _set(db, m, step="Joining picture and sound", percent=88)
        await asyncio.to_thread(_join, tmp, [v for v, _, _ in spoken], lengths, "video.mp4")
        await asyncio.to_thread(_finish, db, m, tmp / "video.mp4", (w, h), sum(lengths))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _script_spec(data: dict) -> dict:
    fmt = data.get("format") or "vertical"
    language = data.get("language") or "en"
    voice = data.get("voice") or "female"
    if fmt not in FORMATS or language not in LANGUAGES or voice not in VOICE_LABELS:
        raise SocialError("Unknown video format, language or voice.")
    scenes = clean_scenes(data.get("scenes"))
    if not scenes:
        raise SocialError("Add at least one scene with a headline or something to say.")
    if len(script_text({"scenes": scenes})) > MAX_SCRIPT_CHARS:
        raise SocialError(f"The script is too long (over {MAX_SCRIPT_CHARS:,} characters). Split it into two videos.")
    return {"format": fmt, "language": language, "voice": voice, "captions": bool(data.get("captions", True)),
            "scenes": scenes, "topic": str(data.get("topic") or "")[:400]}


def create(db: Session, user_id: str, data: dict) -> SocialMedia:
    spec = _script_spec(data)
    title = str(data.get("title") or spec["scenes"][0]["headline"] or "Untitled video").strip()
    m = new_row(db, user_id, title, {**spec, "origin": "ai"})
    _start(db, m, _render_script, "Starting")
    return m


def update(db: Session, m: SocialMedia, data: dict) -> SocialMedia:
    """Change the script or look of an AI video and make it again."""
    origin = _spec(m).get("origin", "ai")
    if origin == "upload":
        raise SocialError("This is an uploaded video: use the clip editor.")
    if origin not in {"ai", "daily"}:  # their "script" only records what is said, it cannot make the video again
        raise SocialError("This video was made in another studio: change it there and export it again.")
    if is_running(m.id):
        raise SocialError("This video is already being made.")
    if used_by(db, m):
        raise SocialError("This video is used by an approved, scheduled or published post, so it can no longer be "
                          "changed. Make a new video instead.")
    spec = _script_spec(data)
    if data.get("title"):
        m.title = str(data["title"]).strip()[:200]
    m.size = spec["format"]
    m.spec = dumps({**_spec(m), **spec})
    _start(db, m, _render_script, "Starting")
    return m


# ===================================================================== uploads and clip editing
def _source_path(m: SocialMedia) -> Path:
    return service.media_dir(m.user_id) / (_spec(m).get("source") or "-")


def clean_edit(data: dict, seconds: float) -> dict:
    start = max(0.0, float(data.get("start") or 0))
    end = min(seconds, float(data.get("end") or seconds))
    if end - start < 1:
        raise SocialError("The clip must be at least 1 second long.")
    fmt = data.get("format") or "original"
    fit = data.get("fit") or "blur"
    if fmt not in {"original", *FORMATS} or fit not in {"blur", "crop"}:
        raise SocialError("Unknown clip format.")
    speed = float(data.get("speed") or 1)
    if not 0.5 <= speed <= 2:
        raise SocialError("Speed must be between 0.5 and 2.")
    return {"start": round(start, 2), "end": round(end, 2), "format": fmt, "fit": fit, "speed": speed,
            "mute": bool(data.get("mute")), "text": " ".join(str(data.get("text") or "").split())[:120],
            "logo": bool(data.get("logo"))}


async def _render_clip(db: Session, m: SocialMedia) -> None:
    spec, src = _spec(m), _source_path(m)
    if not src.is_file():
        raise SocialError("The original upload is no longer on the server: upload the video again.")
    e = spec["edit"]
    exe = ff.ffmpeg_exe()
    tmp = Path(tempfile.mkdtemp(prefix="clip-", dir=service.media_dir(m.user_id)))
    try:
        _set(db, m, step="Reading the video", percent=10)
        # phones store upright video sideways plus a rotation flag: decode one frame to learn the real shape
        await asyncio.to_thread(_ffmpeg, ["-ss", f"{e['start']:.2f}", "-i", str(src), "-frames:v", "1", "first.png"],
                                tmp, 120)
        with Image.open(tmp / "first.png") as first:
            sw, sh = first.size
        if e["format"] == "original":
            scale = min(1.0, 1920 / max(sw, sh))
            w, h = 2 * round(sw * scale / 2), 2 * round(sh * scale / 2)
        else:
            w, h, *_ = FORMATS[e["format"]]
        length = (e["end"] - e["start"]) / e["speed"]
        if e["format"] == "original" or e["fit"] == "crop":
            graph = f"[0:v]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}"
        else:
            graph = (f"[0:v]split[x][y];[x]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},"
                     f"boxblur=24:2,eq=brightness=-0.12[bg];[y]scale={w}:{h}:force_original_aspect_ratio=decrease[fg];"
                     "[bg][fg]overlay=(W-w)/2:(H-h)/2")
        graph += f",setsar=1,setpts=PTS/{e['speed']},fps={FPS}[base]"
        inputs = ["-ss", f"{e['start']:.3f}", "-t", f"{e['end'] - e['start']:.3f}", "-i", str(src)]
        if e["text"] or e["logo"]:
            brand = service.brand_dict(service.get_brand(db, m.user_id))
            layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
            k = min(w, h)
            if e["logo"]:
                graphics._badge(ImageDraw.Draw(layer), layer, int(k * 0.06), int(k * 0.06), int(k * 0.075), brand,
                                {**brand["colors"], "text": "#FFFFFF"})
            if e["text"]:
                strip = _caption_strip(w, int(k * 0.3), e["text"], int(k * 1.15))
                layer.alpha_composite(strip, (0, int(h * 0.12)))
            layer.save(tmp / "layer.png")
            inputs += ["-i", "layer.png"]
            graph += ";[base][1:v]overlay=0:0,format=yuv420p[v]"
        else:
            graph += ";[base]format=yuv420p[v]"
        has_audio = bool((await asyncio.to_thread(ff.probe, exe, src))["audio"]) and not e["mute"]
        if has_audio:
            graph += f";[0:a]atempo={e['speed']},aresample=48000[a]"
            sound = ["-map", "[a]"]
        else:  # some platforms refuse a video without a sound track, so give it a silent one
            inputs += ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]
            sound = ["-map", f"{sum(1 for x in inputs if x == '-i') - 1}:a"]
        _set(db, m, step="Converting the video", percent=30, has_audio=has_audio)
        await asyncio.to_thread(_ffmpeg, [*inputs, "-filter_complex", graph, "-map", "[v]", *sound, *ENCODE, "-c:a",
                                          "aac", "-b:a", "160k", "-t", f"{length:.3f}", "-movflags", "+faststart",
                                          "video.mp4"], tmp)
        _set(db, m, step="Checking the result", percent=92)
        await asyncio.to_thread(_finish, db, m, tmp / "video.mp4", (w, h), length)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


async def import_upload(db: Session, user_id: str, path: Path, filename: str) -> SocialMedia:
    """Take over an uploaded file (already on disk), check it is a video and convert it in the background."""
    exe = ff.ffmpeg_exe()
    if not exe:
        raise SocialError("FFmpeg is not available on this server (pip install imageio-ffmpeg).")
    try:
        info = await asyncio.to_thread(ff.probe, exe, path)
    except (OSError, subprocess.SubprocessError) as exc:
        raise SocialError("The video could not be read.") from exc
    seconds = info["seconds"]
    if not info["video"] or not seconds or seconds < 1:
        raise SocialError("That file is not a readable video of at least 1 second (use MP4, MOV or WebM).")
    if seconds > MAX_UPLOAD_SECONDS:
        raise SocialError(f"Videos can be up to {MAX_UPLOAD_SECONDS // 60} minutes long.")
    m = new_row(db, user_id, Path(filename or "video").stem, {"origin": "upload", "source_seconds": seconds,
                                                              "format": "original",
                                                              "edit": clean_edit({}, seconds)})
    name = f"{m.public_token}-src{Path(filename).suffix.lower()}"
    shutil.move(str(path), service.media_dir(user_id) / name)
    m.spec = dumps({**_spec(m), "source": name})
    db.commit()
    _start(db, m, _render_clip, "Reading the video")
    return m


def edit_clip(db: Session, m: SocialMedia, data: dict) -> SocialMedia:
    spec = _spec(m)
    if spec.get("origin") != "upload":
        raise SocialError("Only uploaded videos have a clip editor: change the scenes of an AI video instead.")
    if is_running(m.id):
        raise SocialError("This video is already being made.")
    if used_by(db, m):
        raise SocialError("This video is used by an approved, scheduled or published post, so it can no longer be "
                          "changed. Upload it again to make another version.")
    edit = clean_edit(data, float(spec.get("source_seconds") or 0))
    m.spec = dumps({**spec, "edit": edit})
    _start(db, m, _render_clip, "Reading the video")
    return m


def adopt(db: Session, user_id: str, path: Path, title: str, script: str = "") -> SocialMedia:
    """Copy a finished video from another module (Creator Studio) into the library, ready to publish."""
    tmp = Path(tempfile.mkdtemp(prefix="adopt-", dir=service.media_dir(user_id)))
    m = new_row(db, user_id, title, {"origin": "creator", "state": "ready",
                                     "scenes": [{"headline": "", "say": script[:MAX_SCRIPT_CHARS], "media_id": ""}]
                                     if script else []})
    try:
        shutil.copyfile(path, tmp / "video.mp4")
        _finish(db, m, tmp / "video.mp4", None, None)
    except BaseException:
        db.delete(m)
        db.commit()
        raise
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return m


# ===================================================================== the daily video
async def _pick_topic(db: Session, user_id: str) -> str:
    """The first topic in the owner's queue, else a fresh idea from research on the content pillars."""
    from . import content

    s = service.get_settings(db, user_id)
    plan = service.video_plan(s)
    if plan["topics"]:
        topic = plan["topics"].pop(0)
        s.video_plan = dumps(plan)
        db.commit()
        return topic
    found = await content.research(db, user_id, "")
    if not found["ideas"]:
        raise SocialError("There is no topic to make a video about: add topics to the queue, or content pillars to "
                          "your brand.")
    idea = found["ideas"][0]
    return f"{idea['topic']} — {idea.get('angle', '')}".strip(" —")


async def _daily(db: Session, m: SocialMedia, actor: str) -> None:
    from . import content

    uid = m.user_id
    plan = service.video_plan(service.get_settings(db, uid))
    topic = _spec(m).get("topic") or await _pick_topic(db, uid)
    _set(db, m, topic=topic, step="Writing the script", percent=4)
    script = await write_script(db, uid, topic, language=plan["language"], seconds=plan["seconds"],
                                notes=content.what_worked(db, uid))
    m.title = script["title"][:200]
    _set(db, m, scenes=script["scenes"])
    await _render_script(db, m)
    connected = {a.platform for a in db.query(SocialAccount).filter(SocialAccount.user_id == uid,
                                                                    SocialAccount.status == "connected")}
    targets = [p for p in plan["platforms"] or sorted(connected) if p in connected and p in rules.VIDEO]
    if not targets:
        activity(db, uid, "video.daily", f"{m.title}: made, but no account is connected to post it to", level="warn")
        notify(db, uid, "social.video", f"Today's video is ready: {m.title}"[:200],
               "Connect an account to have it posted, or download it from Video studio.", link="social-video")
        return
    _set(db, m, step="Writing the captions", percent=95)
    proposal = await content.generate(db, uid, topic=m.title, platforms=targets, category="educational",
                                      notes="Write the caption that goes with a video. The video says:\n"
                                            + script_text(_spec(m))[:1700])
    variants = [{"platform": v["platform"], "caption": v["caption"], "hashtags": v["hashtags"], "link": v["link"],
                 "extra": {**v["extra"], **({"video_title": m.title[:100]} if v["platform"] == "youtube" else {})}}
                for v in proposal["variants"]]
    posts = service.create_group(db, uid, title=m.title, category="educational", variants=variants, media_id=m.id,
                                 origin="autopilot", submit=True, actor=actor)
    for p in posts:
        if p.status == "approved" and p.account_id:
            try:
                service.schedule(db, p, None, actor=actor)
            except SocialError as exc:
                activity(db, uid, "video.unscheduled", f"{p.platform}: {exc}", post_id=p.id, level="warn")
    waiting = sum(1 for p in posts if p.status == "pending_approval")
    planned = sum(1 for p in posts if p.status == "scheduled")
    activity(db, uid, "video.daily", f"{m.title}: {planned} scheduled, {waiting} awaiting approval")


def run_daily(db: Session, user_id: str, actor: str = "you", topic: str = "") -> SocialMedia:
    """Start today's video in the background: topic -> script -> voice and pictures -> captions -> approval routing
    -> next free posting slots."""
    if not service._llm().available:
        raise SocialError("The daily video is written by the language model: connect one in AI Models first.")
    plan = service.video_plan(service.get_settings(db, user_id))
    m = new_row(db, user_id, topic or f"Video for {datetime.now(UTC):%d %b %Y}", {
        "origin": "daily", "topic": topic, "format": plan["format"], "language": plan["language"],
        "voice": plan["voice"], "captions": True, "scenes": []})

    async def work(s: Session, row: SocialMedia) -> None:
        await _daily(s, row, actor)

    _start(db, m, work, "Choosing a topic")
    return m


def options() -> dict:
    return {"formats": [{"id": k, "width": w, "height": h, "label": label, "use": use}
                        for k, (w, h, label, use) in FORMATS.items()],
            "languages": [{"id": k, "label": v} for k, v in LANGUAGES.items()],
            "voices": [{"id": k, "label": v} for k, v in VOICE_LABELS.items()],
            "platforms": list(rules.VIDEO), "max_scenes": MAX_SCENES, "max_upload_mb": settings.social_video_max_mb,
            "ffmpeg": bool(ff.ffmpeg_exe()), "llm": service._llm().available}


def valid_upload_name(name: str) -> bool:
    return bool(re.search(r"\.\w+$", name or "")) and Path(name).suffix.lower() in VIDEO_EXTENSIONS
