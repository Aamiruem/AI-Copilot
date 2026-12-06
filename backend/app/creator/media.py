"""Video production: branded scene cards + the voiceover (+ subtitles) -> MP4, rendered with FFmpeg.

- long:  1920 x 1080 for YouTube. One card per script part (intro, each section, wrap-up), timed by each part's
         share of the narration over the measured voiceover length; subtitles burned in when FFmpeg has libass.
- short: 1080 x 1920 for YouTube Shorts / Instagram Reels. The Short script gets its own voiceover; cards follow its
         real sentence timings, and the subtitles ride along as a selectable track.
Audio is loudness-normalised (EBU R128, -16 LUFS). Every render is probed afterwards (streams, size, duration) and
rejected if it does not match. All visuals are generated here and the voice is synthetic: no third-party media.
FFmpeg comes from the imageio-ffmpeg wheel (a bundled binary), or from PATH.
"""
from __future__ import annotations

import asyncio
import re
import shutil
import subprocess
import tempfile
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy.orm import Session

from ..models import CreatorPackage, dumps, loads
from . import studio
from .studio import CreatorError

FORMATS = {"long": (1920, 1080), "short": (1080, 1920)}
RENDER_TIMEOUT = 900
_caps: dict[str, bool] = {}
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)  # no console flash from the desktop app on Windows


def ffmpeg_exe() -> str | None:
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:  # noqa: BLE001 - wheel missing or binary not downloadable
        return shutil.which("ffmpeg")


def _run(cmd: list[str], cwd: str | None = None, timeout: int = 60) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout, creationflags=_NO_WINDOW,
                          encoding="utf-8", errors="replace")


def burns_subtitles(exe: str) -> bool:
    if exe not in _caps:
        try:
            _caps[exe] = " subtitles " in _run([exe, "-hide_banner", "-filters"]).stdout
        except (OSError, subprocess.SubprocessError):
            _caps[exe] = False
    return _caps[exe]


def probe(exe: str, path: Path) -> dict:
    """Streams, size and duration of a media file, read by FFmpeg itself."""
    err = _run([exe, "-hide_banner", "-i", str(path)]).stderr
    out: dict = {"seconds": None, "width": None, "height": None, "video": None, "audio": None, "subtitle": False}
    if m := re.search(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", err):
        out["seconds"] = round(int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3]), 2)
    if m := re.search(r"Stream #\S+.*?Video: (\w+).*?, (\d{2,5})x(\d{2,5})", err):
        out["video"], out["width"], out["height"] = m[1], int(m[2]), int(m[3])
    if m := re.search(r"Stream #\S+.*?Audio: (\w+)", err):
        out["audio"] = m[1]
    out["subtitle"] = bool(re.search(r"Stream #\S+.*?Subtitle:", err))
    return out


def _first_sentence(text: str, limit: int = 110) -> str:
    s = re.split(r"(?<=[.!?।])\s+", (text or "").strip())[0]
    return s if len(s) <= limit else s[:limit].rsplit(" ", 1)[0] + "…"


def shares(texts: list[str], total: float, minimum: float = 2.0) -> list[float]:
    """Split `total` seconds across parts by their character share, at least `minimum` each, summing to total."""
    sizes = [max(1, len(t)) for t in texts]
    raw = [total * s / sum(sizes) for s in sizes]
    low = [max(minimum, r) for r in raw]
    scale = total / sum(low)
    out = [round(x * scale, 3) for x in low]
    out[-1] = round(total - sum(out[:-1]), 3)
    return out


def long_scenes(c: dict, total: float) -> list[tuple[dict, float]]:
    parts: list[tuple[dict, str]] = []
    if c.get("hook"):
        parts.append(({"label": "", "headline": c.get("title", ""), "subline": _first_sentence(c["hook"])}, c["hook"]))
    for i, s in enumerate(c.get("sections", []), 1):
        parts.append(({"label": f"{i:02d}", "headline": s.get("heading") or f"Part {i}",
                       "subline": _first_sentence(s.get("text", ""))}, s.get("text", "")))
    if c.get("cta"):
        parts.append(({"label": "Next", "headline": (c.get("thumbnail") or {}).get("headline") or c.get("title", ""),
                       "subline": _first_sentence(c["cta"])}, c["cta"]))
    if not parts:
        raise CreatorError("There is no script to turn into scenes.")
    return list(zip([p for p, _ in parts], shares([t for _, t in parts], total), strict=True))


def short_scenes(cues: list[tuple[float, float, str]], total: float, title: str) -> list[tuple[dict, float]]:
    """One card per one or two spoken sentences, cut exactly where the voice moves on."""
    groups: list[tuple[float, str]] = []
    for start, _dur, text in cues:
        if groups and len(groups[-1][1]) + len(text) <= 120 and groups[-1][1].count(".") < 2:
            groups[-1] = (groups[-1][0], f"{groups[-1][1]} {text}".strip())
        else:
            groups.append((start, text.strip()))
    if not groups:
        return [({"label": "Short", "headline": title}, total)]
    out = []
    for i, (start, text) in enumerate(groups):
        begin = 0.0 if i == 0 else start
        end = groups[i + 1][0] if i + 1 < len(groups) else total
        out.append(({"label": "" if i else "Short", "headline": text}, max(0.5, round(end - begin, 3))))
    return out


async def _short_voice(db: Session, pkg: CreatorPackage) -> tuple[Path, list[tuple[float, float, str]], float]:
    c = loads(pkg.content, {})
    text = studio.speech_text((c.get("short") or {}).get("script", ""))
    if not text:
        raise CreatorError("This package has no Short script.")
    voice, rate, pitch = studio.voice_for(db, pkg, "", text)
    try:
        audio, cues = await studio._tts(text, voice, rate, pitch)
    except Exception as exc:  # noqa: BLE001 - the online voice service failed
        raise CreatorError(f"The voice service failed: {exc}. Try again.", 502) from exc
    if not audio:
        raise CreatorError("The voice service returned no audio. Try again.", 502)
    pkg.short_voice_file = f"{pkg.id}-short.mp3"
    path = studio.creator_dir(pkg.user_id) / pkg.short_voice_file
    path.write_bytes(audio)
    pkg.short_subtitles = studio.srt(cues)
    return path, cues, round(max((s + d for s, d, _ in cues), default=0), 2)


def _srt_cues(text: str) -> list[tuple[float, float, str]]:
    """Back from SRT to (start, duration, text), to time Short cards from a voiceover made earlier."""
    def sec(t: str) -> float:
        h, m, rest = t.split(":")
        s, ms = rest.split(",")
        return int(h) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000

    out = []
    for block in text.strip().split("\n\n"):
        lines = block.splitlines()
        if len(lines) >= 3 and "-->" in lines[1]:
            a, b = (x.strip() for x in lines[1].split("-->"))
            out.append((sec(a), sec(b) - sec(a), " ".join(lines[2:])))
    return out


def video_path(pkg: CreatorPackage, kind: str) -> Path:
    meta = (loads(pkg.videos, {}) or {}).get(kind)
    path = studio.creator_dir(pkg.user_id) / (meta or {}).get("file", "")
    if not meta or not path.is_file():
        raise CreatorError("This video has not been rendered yet.", 404)
    return path


async def render(db: Session, pkg: CreatorPackage, kind: str) -> dict:
    from ..social import graphics
    from ..social import service as social

    if kind not in FORMATS:
        raise CreatorError("Choose long or short.")
    exe = ffmpeg_exe()
    if not exe:
        raise CreatorError("FFmpeg is not available on this server (pip install imageio-ffmpeg).", 503)
    c = loads(pkg.content, {})
    folder = studio.creator_dir(pkg.user_id)
    if kind == "long":
        audio = studio._voice_path(pkg)
        if not pkg.voice_file or not audio.is_file() or not pkg.voice_seconds:
            raise CreatorError("Create the voiceover first: the video is timed to it.")
        total, subs = float(pkg.voice_seconds), pkg.subtitles
        scenes = long_scenes(c, total)
    else:
        audio = folder / (pkg.short_voice_file or "-")
        if pkg.short_voice_file and audio.is_file() and pkg.short_subtitles:
            cues = _srt_cues(pkg.short_subtitles)
            total = round(max((s + d for s, d, _ in cues), default=0), 2)
        else:
            audio, cues, total = await _short_voice(db, pkg)
        subs = pkg.short_subtitles
        scenes = short_scenes(cues, total, (c.get("short") or {}).get("title") or c.get("title", ""))
    measured = (await asyncio.to_thread(probe, exe, audio))["seconds"]
    if measured and abs(measured - total) > 0.05:  # time the pictures to the real audio, not the last subtitle
        scale = measured / total if total > 0 else 1
        total = measured
        scenes = [(spec, round(secs * scale, 3)) for spec, secs in scenes]
    if total <= 0:
        raise CreatorError("The voiceover has no measurable length.")
    w, h = FORMATS[kind]
    brand = social.brand_dict(social.get_brand(db, pkg.user_id))
    burn = kind == "long" and bool(subs) and burns_subtitles(exe)
    out_name = f"{pkg.id}-{kind}.mp4"
    tmp = Path(tempfile.mkdtemp(prefix="render-", dir=folder))
    try:
        lines = []
        for i, (spec, secs) in enumerate(scenes):
            name = f"scene{i:02d}.png"
            (tmp / name).write_bytes(graphics.png_bytes(graphics.render_slide(w, h, "headline", spec, brand)))
            lines += [f"file '{name}'", f"duration {secs:.3f}"]
        lines.append(lines[-2])  # the concat demuxer needs the last image twice to hold it
        (tmp / "list.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
        shutil.copyfile(audio, tmp / "voice.mp3")
        cmd = [exe, "-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", "list.txt",
               "-i", "voice.mp3"]
        track = bool(subs) and not burn
        if subs:
            (tmp / "subs.srt").write_text(subs, encoding="utf-8")
        if track:
            cmd += ["-i", "subs.srt", "-map", "0:v", "-map", "1:a", "-map", "2:s", "-c:s", "mov_text",
                    "-metadata:s:s:0", f"language={'hin' if pkg.language == 'hi' else 'eng'}"]
        if burn:
            cmd += ["-vf", "subtitles=subs.srt:force_style='Fontsize=17,Outline=2,Shadow=0,MarginV=46'"]
        cmd += ["-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-c:v", "libx264", "-preset", "veryfast", "-tune",
                "stillimage", "-r", "25", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
                # -shortest alone overshoots when a video filter buffers frames: cap at the measured audio length
                "-shortest", "-t", f"{total:.3f}", "-movflags", "+faststart", out_name]
        try:
            res = await asyncio.to_thread(_run, cmd, str(tmp), RENDER_TIMEOUT)
        except subprocess.TimeoutExpired as exc:
            raise CreatorError("Rendering took longer than 15 minutes and was stopped.", 504) from exc
        made = tmp / out_name
        if res.returncode != 0 or not made.is_file():
            tail = (res.stderr or "").strip().splitlines()[-1:] or ["no output"]
            raise CreatorError(f"FFmpeg could not render the video: {tail[0][:300]}", 500)
        info = await asyncio.to_thread(probe, exe, made)
        problems = []
        if (info["width"], info["height"]) != (w, h):
            problems.append(f"size {info['width']}x{info['height']} instead of {w}x{h}")
        if not info["audio"]:
            problems.append("no audio track")
        if info["seconds"] is None or abs(info["seconds"] - total) > 1.5:
            problems.append(f"length {info['seconds']} s instead of {total:.1f} s")
        if problems:
            raise CreatorError("The rendered video failed verification: " + "; ".join(problems), 500)
        final = folder / out_name
        shutil.move(str(made), final)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    meta = {"file": out_name, "seconds": info["seconds"], "width": w, "height": h, "bytes": final.stat().st_size,
            "scenes": len(scenes), "video": info["video"], "audio": info["audio"],
            "subtitles": "burned in" if burn else "selectable track" if track else "none",
            "rendered_at": datetime.now(UTC).isoformat(), "version": pkg.version}
    videos = loads(pkg.videos, {}) or {}
    videos[kind] = meta
    pkg.videos = dumps(videos)
    pkg.updated_at = datetime.now(UTC)
    db.commit()
    return meta


def drop_videos(pkg: CreatorPackage, kinds: tuple[str, ...] = ("long", "short")) -> None:
    """Delete rendered videos (and the Short's voice when its script changed) that no longer match the script."""
    videos = loads(pkg.videos, {}) or {}
    for k in kinds:
        meta = videos.pop(k, None)
        if meta:
            (studio.creator_dir(pkg.user_id) / meta["file"]).unlink(missing_ok=True)
    pkg.videos = dumps(videos)
