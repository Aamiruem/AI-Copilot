"""NEXORA's engine: turns a saved timeline into a finished video, and the automatic editing tools.

How an export works:
1. Every clip becomes a short file with the same size, frame rate and sound format. These files are kept in the project's
   `cache` folder under a name made from everything that affects them, so exporting again only redoes changed clips.
2. The clips of the first video track are joined end to end. Clips on other video tracks are laid on top, sound of every
   track is mixed (music can step back while the main track is heard) and captions are drawn.
3. The result goes to the Video studio library, where it can be watched, downloaded and posted.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

import httpx
import numpy as np
from PIL import Image, ImageDraw, ImageOps
from sqlalchemy.orm import Session

from .config import settings
from .creator import media as ff
from .creator import studio
from .crm import media as speech
from .models import SocialMedia
from .social import graphics, service, video
from .social.service import SocialError

FPS = 30
SIZES = {"16:9": (1920, 1080), "9:16": (1080, 1920), "1:1": (1080, 1080), "4:5": (1080, 1350)}
LOOKS = {  # name -> FFmpeg filter; the editor previews the same looks with CSS
    "none": "",
    "bright": "eq=brightness=0.06:contrast=1.05",
    "vivid": "eq=saturation=1.45:contrast=1.08",
    "warm": "colorbalance=rm=0.10:gm=0.02:bm=-0.10",
    "cool": "colorbalance=rm=-0.08:bm=0.12",
    "mono": "hue=s=0",
    "cinema": "eq=contrast=1.18:saturation=0.85:brightness=-0.03",
}
FITS = ("blur", "crop", "black")
MAX_EXPORT_SECONDS = 30 * 60
CACHE_VERSION = "1"  # change when clips are made differently, so old cached clips are not used
PICTURE_SECONDS = 24 * 60 * 60  # a picture can be shown for any length


def clip_seconds(clip: dict) -> float:
    """Length on the timeline, on whole frames so sound and picture never drift apart."""
    return max(1, round((clip["source_end"] - clip["source_start"]) / (clip.get("speed") or 1) * FPS)) / FPS


def main_track(timeline: dict) -> dict | None:
    return next((t for t in timeline["tracks"] if t["kind"] == "video"), None)


# ===================================================================== clips
def _run(args: list[str], cwd: Path) -> None:
    video._ffmpeg(args, cwd)


def _tempo(speed: float) -> str:
    steps = []
    while speed < 0.5:
        steps.append("atempo=0.5")
        speed /= 0.5
    return ",".join([*steps, f"atempo={speed:.4f}"])


def _clip_key(clip: dict, src: Path, size: tuple[int, int], fast: bool) -> str:
    st = src.stat()
    facts = {k: clip.get(k) for k in ("source_start", "source_end", "speed", "volume", "fade_in", "fade_out", "fit", "look",
                                      "rotate", "flip", "text", "text_pos")}
    raw = json.dumps([CACHE_VERSION, facts, src.name, st.st_size, st.st_mtime_ns, size, fast], sort_keys=True)
    return hashlib.sha256(raw.encode()).hexdigest()[:32]


def _render_clip(clip: dict, src: Path, picture: bool, has_audio: bool, size: tuple[int, int], fast: bool, out: Path) -> None:
    w, h = size
    secs, speed = clip_seconds(clip), clip.get("speed") or 1
    tmp = Path(tempfile.mkdtemp(prefix="clip-", dir=out.parent))
    try:
        turn = {90: "transpose=1,", 180: "hflip,vflip,", 270: "transpose=2,"}.get(clip.get("rotate") or 0, "")
        look = LOOKS.get(clip.get("look") or "none", "")
        first = f"[0:v]{turn}{'hflip,' if clip.get('flip') else ''}{look + ',' if look else ''}"
        fit = clip.get("fit") or "blur"
        inside = f"scale={w}:{h}:force_original_aspect_ratio=decrease:force_divisible_by=2"
        cover = f"scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}"
        if fit == "crop":
            graph = f"{first}{cover}"
        elif fit == "black":
            graph = f"{first}{inside},pad={w}:{h}:(ow-iw)/2:(oh-ih)/2"
        else:  # the blur is made small and enlarged: it looks the same and is many times faster
            sw, sh = w // 8 * 2, h // 8 * 2
            graph = (f"{first}split[x][y];[x]scale={sw}:{sh}:force_original_aspect_ratio=increase,crop={sw}:{sh},"
                     f"boxblur=8:2,scale={w}:{h}:flags=bilinear,eq=brightness=-0.12[bg];[y]{inside}[fg];"
                     "[bg][fg]overlay=(W-w)/2:(H-h)/2")
        if picture:
            with Image.open(src) as im:  # decoded once, at a sensible size, upright whatever the camera flag says
                still = ImageOps.exif_transpose(im).convert("RGB")
                still.thumbnail((2400, 2400))
                still.save(tmp / "still.png", compress_level=1)
            inputs = ["-i", "still.png"]
            graph += f",setsar=1,format=yuv420p,loop=loop=-1:size=1:start=0,setpts=N/{FPS}/TB"
        else:
            inputs = ["-ss", f"{clip['source_start']:.3f}", "-t", f"{clip['source_end'] - clip['source_start']:.3f}",
                      "-i", str(src)]
            graph += f",setsar=1,setpts=(PTS-STARTPTS)/{speed},fps={FPS},tpad=stop=-1:stop_mode=clone,format=yuv420p"
        fade_in, fade_out = min(clip.get("fade_in") or 0, secs / 2), min(clip.get("fade_out") or 0, secs / 2)
        if fade_in:
            graph += f",fade=t=in:st=0:d={fade_in:.2f}"
        if fade_out:
            graph += f",fade=t=out:st={secs - fade_out:.2f}:d={fade_out:.2f}"
        if clip.get("text"):
            k = min(w, h)
            strip_h = int(k * 0.32)
            y = {"top": int(h * 0.06), "middle": (h - strip_h) // 2}.get(clip.get("text_pos"), int(h * 0.94) - strip_h)
            video._caption_strip(w, strip_h, clip["text"], int(k * 1.2)).save(tmp / "text.png")
            inputs += ["-i", "text.png"]
            graph += f"[pic];[pic][1:v]overlay=0:{y // 2 * 2},format=yuv420p"
        graph += "[v]"
        if has_audio and not picture:
            sound = (f"[0:a]{_tempo(speed)},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,"
                     f"volume={clip.get('volume', 1)}")
            if fade_in:
                sound += f",afade=t=in:st=0:d={fade_in:.2f}"
            if fade_out:
                sound += f",afade=t=out:st={secs - fade_out:.2f}:d={fade_out:.2f}"
            graph += f";{sound},apad[a]"
        else:
            graph += ";anullsrc=r=48000:cl=stereo[a]"
        encode = ["-c:v", "libx264", "-preset", "ultrafast" if fast else "veryfast", "-crf", "26" if fast else "19",
                  "-pix_fmt", "yuv420p", "-r", str(FPS)]
        _run([*inputs, "-filter_complex", graph, "-map", "[v]", "-map", "[a]", *encode, "-c:a", "pcm_s16le",
              "-t", f"{secs:.4f}", "clip.mkv"], tmp)
        (tmp / "clip.mkv").replace(out)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# ===================================================================== the whole timeline
def check(timeline: dict) -> float:
    """Seconds of the finished video, or a plain reason why it cannot be made."""
    main = main_track(timeline)
    if not main or not main["clips"]:
        raise SocialError("Add at least one video or picture to the first video track.")
    total = sum(clip_seconds(c) for c in main["clips"])
    if total > MAX_EXPORT_SECONDS:
        raise SocialError(f"Exports can be up to {MAX_EXPORT_SECONDS // 60} minutes long.")
    if total < 1:
        raise SocialError("The video must be at least 1 second long.")
    return total


def spoken(timeline: dict) -> str:
    """Every word shown in the video: it goes through the same review rules as captions do."""
    words = [c.get("text") or "" for t in timeline["tracks"] for c in t["clips"]]
    return "\n".join(w for w in [*words, *(c["text"] for c in timeline.get("captions") or [])] if w)


def _overlay_box(clip: dict, size: tuple[int, int]) -> tuple[int, int, int, int]:
    w, h = size
    if clip.get("box") != "corner":
        return w, h, 0, 0
    bw, bh = w * 34 // 200 * 2, h * 34 // 200 * 2
    pad = min(w, h) * 4 // 100
    return bw, bh, w - bw - pad, pad


async def render(db: Session, m: SocialMedia, folder: Path, assets: dict[str, dict], timeline: dict, aspect: str,
                 fast: bool) -> None:
    total = check(timeline)
    w, h = SIZES[aspect]
    if fast:
        w, h = w // 4 * 2, h // 4 * 2
    cache = folder / "cache"
    cache.mkdir(parents=True, exist_ok=True)
    main = main_track(timeline)
    exe = ff.ffmpeg_exe()

    jobs: list[tuple[dict, tuple[int, int], Path]] = []
    sound_of: dict[str, bool] = {}
    for track in timeline["tracks"]:
        if track["kind"] != "video":
            continue
        for clip in track["clips"]:
            asset = assets[clip["asset_id"]]
            src = folder / asset["storage_name"]
            if not src.is_file():
                raise SocialError(f"“{asset['name']}” is no longer on the server: import it again.")
            if asset["id"] not in sound_of:
                sound_of[asset["id"]] = asset["kind"] == "video" and bool(
                    (await asyncio.to_thread(ff.probe, exe, src))["audio"])
            size = (w, h) if track is main else _overlay_box(clip, (w, h))[:2]
            jobs.append((clip, size, cache / f"{_clip_key(clip, src, size, fast)}.mkv"))
    files = {clip["id"]: path for clip, _, path in jobs}
    todo = {path: (clip, size) for clip, size, path in jobs if not path.is_file()}  # the same clip twice is made once
    done = 0
    video._set(db, m, step=f"Making {len(todo)} of {len(files)} clips" if todo else "All clips are ready", percent=5)
    gate = asyncio.Semaphore(2)

    async def one(path: Path, clip: dict, size: tuple[int, int]) -> None:
        nonlocal done
        asset = assets[clip["asset_id"]]
        async with gate:
            await asyncio.to_thread(_render_clip, clip, folder / asset["storage_name"], asset["kind"] == "image",
                                    sound_of[asset["id"]], size, fast, path)
        done += 1
        video._set(db, m, step=f"Making clip {done} of {len(todo)}", percent=5 + round(65 * done / len(todo)))

    try:
        async with asyncio.TaskGroup() as group:
            for path, (clip, size) in todo.items():
                group.create_task(one(path, clip, size))
    except* Exception as failed:
        raise failed.exceptions[0] from None  # the first clip that failed says why

    video._set(db, m, step="Joining everything", percent=74)
    tmp = Path(tempfile.mkdtemp(prefix="nexora-", dir=service.media_dir(m.user_id)))
    try:
        await asyncio.to_thread(_mix, tmp, folder, assets, timeline, files, (w, h), total, fast)
        video._set(db, m, step="Checking the result", percent=95)
        await asyncio.to_thread(video._finish, db, m, tmp / "video.mp4", (w, h), total)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    keep = {p.name for p in files.values()}
    # keep the other quality's clips too, but not clips of edits that are long gone
    old = sorted((p for p in cache.glob("*.mkv") if p.name not in keep), key=lambda p: p.stat().st_mtime, reverse=True)
    for p in old[len(keep) + 20:]:
        p.unlink(missing_ok=True)


def _mix(tmp: Path, folder: Path, assets: dict[str, dict], timeline: dict, files: dict[str, Path], size: tuple[int, int],
         total: float, fast: bool) -> None:
    w, h = size
    main = main_track(timeline)
    (tmp / "main.txt").write_text(
        "".join(f"file '{files[c['id']].as_posix()}'\n" for c in main["clips"]).replace("\\", "/"), encoding="utf-8")
    args, graph, n = ["-f", "concat", "-safe", "0", "-i", "main.txt"], [], 1
    picture, voices, music = "0:v", [], []
    for track in timeline["tracks"]:
        for clip in track["clips"]:
            start, secs = clip["start"], clip_seconds(clip)
            if track is main or start >= total:
                continue
            delay = f"adelay={round(start * 1000)}:all=1"
            if track["kind"] == "video":
                _, _, x, y = _overlay_box(clip, size)
                args += ["-i", str(files[clip["id"]])]
                graph.append(f"[{n}:v]setpts=PTS+{start:.4f}/TB[o{n}]")
                graph.append(f"[{picture}][o{n}]overlay={x}:{y}:eof_action=pass:"
                             f"enable='between(t,{start:.4f},{start + secs:.4f})'[p{n}]")
                graph.append(f"[{n}:a]{delay}[s{n}]")
                picture = f"p{n}"
                voices.append(f"s{n}")
            else:
                asset = assets[clip["asset_id"]]
                src = folder / asset["storage_name"]
                if not src.is_file():
                    raise SocialError(f"“{asset['name']}” is no longer on the server: import it again.")
                args += ["-ss", f"{clip['source_start']:.3f}", "-t", f"{clip['source_end'] - clip['source_start']:.3f}",
                         "-i", str(src)]
                fades = ""
                if fade := min(clip.get("fade_in") or 0, secs / 2):
                    fades += f",afade=t=in:st=0:d={fade:.2f}"
                if fade := min(clip.get("fade_out") or 0, secs / 2):
                    fades += f",afade=t=out:st={secs - fade:.2f}:d={fade:.2f}"
                graph.append(f"[{n}:a:0]{_tempo(clip.get('speed') or 1)},aresample=48000,"
                             f"aformat=sample_fmts=fltp:channel_layouts=stereo,volume={clip.get('volume', 1)}{fades},"
                             f"{delay}[s{n}]")
                (voices if asset.get("voice") else music).append(f"s{n}")
            n += 1

    def join(names: list[str], out: str) -> None:
        chain = "".join(f"[{x}]" for x in names)
        graph.append(f"{chain}amix=inputs={len(names)}:normalize=0:duration=longest[{out}]" if len(names) > 1
                     else f"{chain}anull[{out}]")

    sound = "0:a"
    if voices:
        join(["0:a", *voices], "talk")
        sound = "talk"
    if music:
        join(music, "tune")
        if timeline.get("duck", True):  # music steps back while the main sound is heard
            graph.append(f"[{sound}]asplit[t1][t2];[tune]apad[tp];"
                         "[tp][t2]sidechaincompress=threshold=0.02:ratio=9:attack=20:release=450[low]")
            join(["t1", "low"], "mixed")
        else:
            join([sound, "tune"], "mixed")
        sound = "mixed"
    graph.append(f"[{sound}]alimiter=limit=0.95:level=0,apad,atrim=0:{total:.4f}[a]")

    captions = [c for c in timeline.get("captions") or [] if c["start"] < total and c["text"].strip()]
    if captions:
        k = min(w, h)
        strip_h = int(k * 0.24)
        video._caption_strip(w, strip_h, "", k).save(tmp / "blank.png")
        lines, t = [], 0.0
        for i, c in enumerate(sorted(captions, key=lambda c: c["start"])):
            start, end = max(c["start"], t), min(c["end"], total)
            if end - start < 0.05:
                continue
            if start - t > 0.01:
                lines += ["file 'blank.png'", f"duration {start - t:.3f}"]
            video._caption_strip(w, strip_h, c["text"], k).save(tmp / f"cap{i:04d}.png", compress_level=1)
            lines += [f"file 'cap{i:04d}.png'", f"duration {end - start:.3f}"]
            t = end
        lines += ["file 'blank.png'", f"duration {max(0.05, total - t):.3f}", "file 'blank.png'"]
        (tmp / "caps.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
        args += ["-f", "concat", "-safe", "0", "-i", "caps.txt"]
        graph.append(f"[{picture}][{n}:v]overlay=0:{int(h * (0.68 if h > w else 0.74)) // 2 * 2}:eof_action=repeat[cp]")
        picture = "cp"
        n += 1
    if timeline.get("logo"):
        layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        k = min(w, h)
        brand = timeline["brand"]
        graphics._badge(ImageDraw.Draw(layer), layer, int(k * 0.05), int(k * 0.05), int(k * 0.07), brand,
                        {**brand["colors"], "text": "#FFFFFF"})
        x, y = video._save_cropped(layer, tmp / "logo.png")
        args += ["-i", "logo.png"]
        graph.append(f"[{picture}][{n}:v]overlay={x}:{y}[lg]")
        picture = "lg"
    if picture == "0:v":  # nothing is drawn over the clips: no need to encode the picture a second time
        shown, encode = "0:v", ["-c:v", "copy"]
    else:
        graph.append(f"[{picture}]format=yuv420p[v]")
        shown = "[v]"
        encode = video.ENCODE if not fast else ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "26", "-r", str(FPS)]
    _run([*args, "-filter_complex", ";".join(graph), "-map", shown, "-map", "[a]", *encode, "-c:a", "aac", "-b:a", "192k",
          "-t", f"{total:.4f}", "-movflags", "+faststart", "video.mp4"], tmp)


# ===================================================================== import helpers
def make_thumb(src: Path, kind: str, target: Path) -> None:
    """A small cover for the media bin. A missing cover is never an error."""
    try:
        if kind == "image":
            with Image.open(src) as im:
                img = ImageOps.exif_transpose(im).convert("RGB")
        elif kind == "video":
            frame = target.with_suffix(".tmp.png")
            for at in ("1", "0"):
                ff._run([ff.ffmpeg_exe(), "-y", "-loglevel", "error", "-ss", at, "-i", str(src), "-frames:v", "1", "-vf",
                         "scale=320:-2", str(frame)], None, 60)
                if frame.is_file():
                    break
            with Image.open(frame) as im:
                img = im.convert("RGB")
            frame.unlink(missing_ok=True)
        else:
            return
        img.thumbnail((240, 240))
        img.save(target, "JPEG", quality=72)
    except (OSError, ValueError, subprocess.SubprocessError):
        target.unlink(missing_ok=True)


def thumb_data(path: Path) -> str:
    try:
        return "data:image/jpeg;base64," + base64.b64encode(path.read_bytes()).decode()
    except OSError:
        return ""


def picture_size(path: Path) -> tuple[int, int] | None:
    try:
        with Image.open(path) as im:
            im.verify()
        with Image.open(path) as im:
            return ImageOps.exif_transpose(im).size
    except Exception:  # noqa: BLE001 - Pillow raises many kinds of errors for broken files
        return None


def needs_proxy(info: dict, suffix: str) -> bool:
    """Browsers cannot play every format, and very large footage makes the preview stutter."""
    return bool(info.get("video")) and (suffix not in {".mp4", ".m4v", ".webm"}
                                        or info["video"] not in {"h264", "vp8", "vp9", "av1"}
                                        or min(info.get("width") or 0, info.get("height") or 0) > 1100)


def make_proxy(src: Path, target: Path) -> None:
    part = target.with_name(target.stem + ".part.mp4")
    res = ff._run([ff.ffmpeg_exe(), "-y", "-loglevel", "error", "-i", str(src), "-map", "0:v:0", "-map", "0:a:0?", "-vf",
                   "scale='if(gt(iw,ih),-2,540)':'if(gt(iw,ih),540,-2)'", "-c:v", "libx264", "-preset", "ultrafast", "-crf",
                   "27", "-g", "30", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", str(part)], None,
                  ff.RENDER_TIMEOUT)
    if res.returncode == 0 and part.is_file():
        part.replace(target)
    part.unlink(missing_ok=True)


# ===================================================================== automatic tools
def loudness(src: Path, start: float, end: float, step: float = 0.1) -> np.ndarray:
    """How loud each `step` of a source range is, in dB (about -90 for silence)."""
    rate = 8000
    try:
        res = subprocess.run([ff.ffmpeg_exe(), "-loglevel", "error", "-ss", f"{start:.3f}", "-t", f"{end - start:.3f}", "-i",
                              str(src), "-vn", "-ac", "1", "-ar", str(rate), "-f", "s16le", "-"], capture_output=True,
                             timeout=300, creationflags=ff._NO_WINDOW)
    except subprocess.TimeoutExpired as exc:
        raise SocialError("Listening to this clip took too long. Trim it first.") from exc
    wave = np.frombuffer(res.stdout[:len(res.stdout) // 2 * 2], dtype=np.int16).astype(np.float32) / 32768
    size = int(rate * step)
    count = len(wave) // size
    if not count:
        raise SocialError("This clip has no sound to listen to.")
    rms = np.sqrt((wave[:count * size].reshape(count, size) ** 2).mean(axis=1))
    return 20 * np.log10(np.maximum(rms, 1e-5))


def loud_ranges(db: np.ndarray, start: float, end: float, *, pause: float = 0.5, keep: float = 0.15,
                step: float = 0.1) -> list[tuple[float, float]]:
    """The parts worth keeping: pauses longer than `pause` go, `keep` seconds stay around speech so it can breathe."""
    if db.max() < -60:
        return []
    # "quiet" is judged against this recording: 60% of the way down from its loud parts to its background noise
    loud, floor = float(np.percentile(db, 90)), float(np.percentile(db, 5))
    if loud - floor < 8:
        return [(start, end)]  # even sound all the way: no pauses to find
    limit = max(-55.0, loud - 0.6 * (loud - floor))
    parts: list[list[float]] = []
    for i in np.flatnonzero(db > limit):
        a, b = start + i * step - keep, start + (i + 1) * step + keep
        if parts and a - parts[-1][1] < max(0.0, pause - 2 * keep):
            parts[-1][1] = b
        else:
            parts.append([a, b])
    return [(round(max(start, a), 2), round(min(end, b), 2)) for a, b in parts if min(end, b) - max(start, a) >= 0.25]


def best_ranges(db: np.ndarray, start: float, end: float, seconds: float, step: float = 0.1) -> list[tuple[float, float, float]]:
    """Loudest, liveliest pieces of about 4 seconds as (score, from, to)."""
    piece = min(4.0, seconds, end - start)
    size = max(1, int(piece / step))
    out = []
    for i in range(0, max(1, len(db) - size // 2), size):
        part = db[i:i + size]
        a = start + i * step
        if min(end, a + piece) - a >= 1:
            out.append((float(part.mean() + 0.5 * part.std()), round(a, 2), round(min(end, a + piece), 2)))
    return out


async def voice_over(text: str, language: str, voice: str, target: Path) -> tuple[float, list[dict]]:
    """Speak `text` into an MP3; returns its length and captions that follow the voice."""
    text = studio.speech_text(text)
    if not text:
        raise SocialError("Write what the voice should say.")
    name = video.VOICES[language][voice]
    path, cues, seconds = await video._scene_voice({"say": text, "headline": ""}, name, target.parent, 0)
    path.replace(target)
    return seconds, [{"start": round(s, 2), "end": round(s + d, 2), "text": t} for s, d, t in video.caption_chunks(cues)]


async def listen(src: Path, start: float, end: float) -> list[dict]:
    """Captions for a source range from the speech-to-text service: [{start, end, text}] in source time."""
    if not speech.stt_configured():
        raise SocialError("Automatic captions need a speech-to-text service: set STT_API_URL and STT_API_KEY on the server "
                          "(for example Groq or OpenAI Whisper). You can type captions yourself, or use the AI voice, "
                          "which writes its own.")
    tmp = Path(tempfile.mkdtemp(prefix="stt-"))
    try:
        await asyncio.to_thread(_run, ["-ss", f"{start:.3f}", "-t", f"{end - start:.3f}", "-i", str(src), "-vn", "-ac", "1",
                                       "-ar", "16000", "-b:a", "48k", "a.mp3"], tmp)
        audio = (tmp / "a.mp3").read_bytes()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    if len(audio) > 24 * 1024 * 1024:
        raise SocialError("This clip is too long to caption in one go: split it first.")
    try:
        async with httpx.AsyncClient(timeout=180) as client:
            res = await client.post(settings.stt_api_url.rstrip("/") + "/audio/transcriptions",
                                    headers={"Authorization": f"Bearer {settings.stt_api_key}"},
                                    data={"model": settings.stt_model, "response_format": "verbose_json"},
                                    files={"file": ("clip.mp3", audio, "audio/mpeg")})
    except httpx.HTTPError as exc:
        raise SocialError(f"The speech-to-text service could not be reached: {type(exc).__name__}.") from exc
    if res.status_code >= 400:
        raise SocialError(f"The speech-to-text service refused the request ({res.status_code}).")
    try:
        segments = res.json().get("segments") or []
        cues = [(float(s["start"]), float(s["end"]) - float(s["start"]), re.sub(r"\s+", " ", str(s["text"])).strip())
                for s in segments]
    except (ValueError, KeyError, TypeError, AttributeError) as exc:
        raise SocialError("The speech-to-text service gave no times for the words.") from exc
    return [{"start": round(start + s, 2), "end": round(start + s + d, 2), "text": t}
            for s, d, t in video.caption_chunks([c for c in cues if c[2]])]
