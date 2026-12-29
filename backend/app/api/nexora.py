"""NEXORA projects, verified media imports, timeline edits, automatic tools and export."""

import asyncio
import hashlib
import hmac
import mimetypes
import shutil
import subprocess
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy.orm import Session

from .. import nexora_render as engine
from ..config import settings
from ..creator import media
from ..crm import media as speech
from ..db import get_db
from ..models import NexoraAsset, NexoraProject, User, dumps, iso, loads
from ..security.auth import current_user
from ..social import service, video
from ..social.service import SocialError

router = APIRouter(prefix="/api/nexora", tags=["nexora"])
VIDEO_EXTENSIONS = {".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v"}
AUDIO_EXTENSIONS = {".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg"}
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
MAX_UPLOAD_BYTES = settings.nexora_max_upload_mb * 1024 * 1024
MAX_TRACKS = 16
MAX_CLIPS_PER_TRACK = 500
MAX_TIMELINE_SECONDS = 24 * 60 * 60
PREVIEW_URL_SECONDS = 60 * 60  # an editing session keeps its players open; the editor asks again when a link runs out
_background: set[asyncio.Task] = set()
_proxy_gate: dict[int, asyncio.Semaphore] = {}


class ProjectCreate(BaseModel):
    title: str = Field("Untitled project", min_length=1, max_length=120)
    aspect_ratio: str = Field("16:9", pattern=r"^(16:9|9:16|1:1|4:5)$")


class ProjectUpdate(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=120)
    aspect_ratio: str | None = Field(None, pattern=r"^(16:9|9:16|1:1|4:5)$")


class ClipIn(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    asset_id: str = Field(min_length=1, max_length=36)
    start: float = Field(ge=0, le=MAX_TIMELINE_SECONDS)
    source_start: float = Field(ge=0, le=MAX_TIMELINE_SECONDS)
    source_end: float = Field(gt=0, le=MAX_TIMELINE_SECONDS)
    speed: float = Field(1, ge=0.25, le=4)
    volume: float = Field(1, ge=0, le=2)
    fade_in: float = Field(0, ge=0, le=5)
    fade_out: float = Field(0, ge=0, le=5)
    fit: Literal["blur", "crop", "black"] = "blur"
    look: Literal["none", "bright", "vivid", "warm", "cool", "mono", "cinema"] = "none"
    rotate: Literal[0, 90, 180, 270] = 0
    flip: bool = False
    text: str = Field("", max_length=120)
    text_pos: Literal["top", "middle", "bottom"] = "bottom"
    box: Literal["full", "corner"] = "full"  # clips above the first video track: whole picture or a corner

    @field_validator("start", "source_start", "source_end")
    @classmethod
    def finite_time(cls, value: float) -> float:
        if not (0 <= value <= MAX_TIMELINE_SECONDS):
            raise ValueError("Timeline times must be finite and within 24 hours.")
        return value

    @model_validator(mode="after")
    def positive_source_range(self):
        if self.source_end <= self.source_start:
            raise ValueError("A clip's source end must be after its source start.")
        return self


class TrackIn(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    kind: Literal["video", "audio"]
    name: str = Field(min_length=1, max_length=80)
    clips: list[ClipIn] = Field(default_factory=list, max_length=MAX_CLIPS_PER_TRACK)


class CaptionIn(BaseModel):
    start: float = Field(ge=0, le=MAX_TIMELINE_SECONDS)
    end: float = Field(gt=0, le=MAX_TIMELINE_SECONDS)
    text: str = Field(max_length=200)
    clip: str = Field("", max_length=80)  # the clip these words are spoken in: the editor moves them together


class TimelineIn(BaseModel):
    version: Literal[1] = 1
    fps: int = Field(ge=1, le=120)
    tracks: list[TrackIn] = Field(default_factory=list, max_length=MAX_TRACKS)
    captions: list[CaptionIn] = Field(default_factory=list, max_length=3000)
    duck: bool = True
    logo: bool = False

    @model_validator(mode="after")
    def unique_ids(self):
        track_ids = [track.id for track in self.tracks]
        clip_ids = [clip.id for track in self.tracks for clip in track.clips]
        if len(track_ids) != len(set(track_ids)) or len(clip_ids) != len(set(clip_ids)):
            raise ValueError("Track and clip IDs must be unique.")
        if any(clip.start + clip.source_end - clip.source_start > MAX_TIMELINE_SECONDS for track in self.tracks for clip in track.clips):
            raise ValueError("Timeline clip positions must fit within 24 hours.")
        return self


def _project_dir(user_id: str, project_id: str) -> Path:
    return settings.workspace_path / "nexora" / user_id / project_id


def _project(db: Session, user: User, project_id: str) -> NexoraProject:
    row = db.query(NexoraProject).filter(NexoraProject.id == project_id, NexoraProject.user_id == user.id).first()
    if row is None:
        raise HTTPException(404, "Project not found.")
    return row


def _asset_file(asset: NexoraAsset, suffix: str) -> Path:
    return _project_dir(asset.user_id, asset.project_id) / f"{asset.id}{suffix}"


def _asset_dict(asset: NexoraAsset) -> dict:
    return {
        "id": asset.id,
        "project_id": asset.project_id,
        "name": asset.original_name,
        "mime_type": asset.mime_type,
        "kind": asset.kind,
        "size_bytes": asset.size_bytes,
        "duration_seconds": asset.duration_seconds,
        "width": asset.width,
        "height": asset.height,
        "thumb": engine.thumb_data(_asset_file(asset, ".jpg")) if asset.kind != "audio" else "",
        "created_at": iso(asset.created_at),
    }


def _project_dict(db: Session, row: NexoraProject, *, include_assets: bool = False) -> dict:
    out = {
        "id": row.id,
        "title": row.title,
        "aspect_ratio": row.aspect_ratio,
        "timeline": loads(row.timeline, {"version": 1, "fps": 30, "tracks": []}),
        "created_at": iso(row.created_at),
        "updated_at": iso(row.updated_at),
    }
    if include_assets:
        assets = (
            db.query(NexoraAsset)
            .filter(NexoraAsset.project_id == row.id, NexoraAsset.user_id == row.user_id)
            .order_by(NexoraAsset.created_at.desc())
            .all()
        )
        out["assets"] = [_asset_dict(asset) for asset in assets]
    return out


@router.get("/projects")
def list_projects(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(NexoraProject).filter(NexoraProject.user_id == user.id).order_by(NexoraProject.updated_at.desc()).limit(100).all()
    return {"projects": [_project_dict(db, row) for row in rows]}


@router.post("/projects", status_code=201)
def create_project(req: ProjectCreate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    title = req.title.strip()
    if not title:
        raise HTTPException(422, "Project title cannot be blank.")
    row = NexoraProject(
        user_id=user.id,
        title=title,
        aspect_ratio=req.aspect_ratio,
        timeline=dumps(
            {
                "version": 1,
                "fps": 30,
                "tracks": [
                    {"id": "video-1", "kind": "video", "name": "Video 1", "clips": []},
                    {"id": "audio-1", "kind": "audio", "name": "Audio 1", "clips": []},
                ],
            }
        ),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _project_dict(db, row, include_assets=True)


@router.get("/projects/{project_id}")
def get_project(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _project_dict(db, _project(db, user, project_id), include_assets=True)


@router.patch("/projects/{project_id}")
def update_project(project_id: str, req: ProjectUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = _project(db, user, project_id)
    updates = req.model_dump(exclude_none=True)
    if not updates:
        return _project_dict(db, row)
    if "title" in updates:
        updates["title"] = updates["title"].strip()
        if not updates["title"]:
            raise HTTPException(422, "Project title cannot be blank.")
    for key, value in updates.items():
        setattr(row, key, value)
    row.updated_at = datetime.now(UTC)
    db.commit()
    return _project_dict(db, row)


@router.delete("/projects/{project_id}", status_code=204)
def delete_project(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = _project(db, user, project_id)
    folder = _project_dir(user.id, row.id)
    if folder.exists():
        try:
            shutil.rmtree(folder)
        except OSError as exc:
            raise HTTPException(500, "Project media could not be removed from storage.") from exc
    db.delete(row)
    db.commit()


@router.post("/projects/{project_id}/assets", status_code=201)
async def upload_asset(project_id: str, file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = _project(db, user, project_id)
    original_name = (file.filename or "media").replace("\\", "/").rsplit("/", 1)[-1].strip()
    suffix = Path(original_name).suffix.lower()
    if suffix not in VIDEO_EXTENSIONS | AUDIO_EXTENSIONS | IMAGE_EXTENSIONS:
        raise HTTPException(415, "Choose a supported video, audio or picture file.")
    if MAX_UPLOAD_BYTES < 1:
        raise HTTPException(503, "NEXORA media uploads are disabled by server configuration.")

    folder = _project_dir(user.id, row.id)
    folder.mkdir(parents=True, exist_ok=True)
    asset_id = str(uuid.uuid4())
    storage_name = f"{asset_id}{suffix}"
    target = folder / storage_name
    partial = folder / f".{asset_id}.upload"
    total = 0
    try:
        with partial.open("xb") as output:
            while chunk := await file.read(1024 * 1024):
                total += len(chunk)
                if total > MAX_UPLOAD_BYTES:
                    raise HTTPException(413, f"Media exceeds the {settings.nexora_max_upload_mb} MB upload limit.")
                output.write(chunk)
        if total == 0:
            raise HTTPException(400, "The uploaded file is empty.")
        partial.replace(target)
    except BaseException:
        partial.unlink(missing_ok=True)
        target.unlink(missing_ok=True)
        raise
    finally:
        await file.close()

    if suffix in IMAGE_EXTENSIONS:
        size = await asyncio.to_thread(engine.picture_size, target)
        if size is None:
            target.unlink(missing_ok=True)
            raise HTTPException(415, "The picture could not be read.")
        return await _save_asset(db, row, asset_id, original_name, storage_name, "image", total, engine.PICTURE_SECONDS, *size,
                                 mimetypes.guess_type(original_name)[0] or "image/jpeg")

    exe = media.ffmpeg_exe()
    if not exe:
        target.unlink(missing_ok=True)
        raise HTTPException(503, "FFmpeg is required to validate uploaded media.")
    try:
        info = await asyncio.to_thread(media.probe, exe, target)
    except subprocess.TimeoutExpired as exc:
        target.unlink(missing_ok=True)
        raise HTTPException(504, "Media probing timed out; try a shorter or smaller source file.") from exc
    except OSError as exc:
        target.unlink(missing_ok=True)
        raise HTTPException(503, "FFmpeg could not inspect the uploaded media.") from exc
    has_video, has_audio = bool(info.get("video")), bool(info.get("audio"))
    kind = "audio" if suffix in AUDIO_EXTENSIONS else "video"
    if not (has_video or has_audio) or (kind == "video" and not has_video) or (kind == "audio" and not has_audio):
        target.unlink(missing_ok=True)
        raise HTTPException(415, "The file does not contain a supported stream for its file type.")
    duration = info.get("seconds")
    if not isinstance(duration, (int, float)) or duration <= 0:
        target.unlink(missing_ok=True)
        raise HTTPException(422, "The media duration could not be verified.")
    guessed_mime = mimetypes.guess_type(original_name)[0] or file.content_type or "application/octet-stream"
    if not guessed_mime.startswith(("audio/", "video/")):
        target.unlink(missing_ok=True)
        raise HTTPException(415, "The file does not have a supported audio/video content type.")

    if kind == "video" and engine.needs_proxy(info, suffix):
        task = asyncio.create_task(_proxy(target, folder / f"{asset_id}.proxy.mp4"))
        _background.add(task)
        task.add_done_callback(_background.discard)
    return await _save_asset(db, row, asset_id, original_name, storage_name, kind, total, float(duration), info.get("width"),
                             info.get("height"), guessed_mime)


async def _proxy(src: Path, target: Path) -> None:
    """Make a light copy the browser can play smoothly; the export always uses the original."""
    async with _proxy_gate.setdefault(id(asyncio.get_running_loop()), asyncio.Semaphore(1)):
        try:
            await asyncio.to_thread(engine.make_proxy, src, target)
        except (OSError, subprocess.SubprocessError):
            pass  # the original is previewed instead


async def _save_asset(db: Session, row: NexoraProject, asset_id: str, name: str, storage_name: str, kind: str, size: int,
                      seconds: float, width: int | None, height: int | None, mime: str) -> dict:
    asset = NexoraAsset(id=asset_id, project_id=row.id, user_id=row.user_id, original_name=name[:255], storage_name=storage_name,
                        mime_type=mime, kind=kind, size_bytes=size, duration_seconds=seconds, width=width, height=height)
    await asyncio.to_thread(engine.make_thumb, _project_dir(row.user_id, row.id) / storage_name, kind, _asset_file(asset, ".jpg"))
    db.add(asset)
    row.updated_at = datetime.now(UTC)
    db.commit()
    db.refresh(asset)
    return _asset_dict(asset)


@router.delete("/projects/{project_id}/assets/{asset_id}", status_code=204)
def delete_asset(project_id: str, asset_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = _project(db, user, project_id)
    asset = (
        db.query(NexoraAsset).filter(NexoraAsset.id == asset_id, NexoraAsset.project_id == row.id, NexoraAsset.user_id == user.id).first()
    )
    if asset is None:
        raise HTTPException(404, "Media asset not found.")
    folder = _project_dir(user.id, row.id)
    target = folder / asset.storage_name
    if target.exists():
        try:
            target.unlink()
        except OSError as exc:
            raise HTTPException(500, "Media could not be removed from storage.") from exc
    for suffix in (".jpg", ".proxy.mp4"):
        _asset_file(asset, suffix).unlink(missing_ok=True)
    timeline = loads(row.timeline, {"version": 1, "fps": 30, "tracks": []})
    for track in timeline.get("tracks", []):
        track["clips"] = [clip for clip in track.get("clips", []) if clip.get("asset_id") != asset.id]
    row.timeline = dumps(timeline)
    row.updated_at = datetime.now(UTC)
    db.delete(asset)
    db.commit()


@router.put("/projects/{project_id}/timeline")
def save_timeline(project_id: str, req: TimelineIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = _project(db, user, project_id)
    ids = {clip.asset_id for track in req.tracks for clip in track.clips}
    assets = (
        db.query(NexoraAsset).filter(NexoraAsset.project_id == row.id, NexoraAsset.user_id == user.id, NexoraAsset.id.in_(ids)).all()
        if ids
        else []
    )
    by_id = {asset.id: asset for asset in assets}
    if ids != set(by_id):
        raise HTTPException(422, "Timeline contains a media asset that is not in this project.")
    for track in req.tracks:
        expected = "audio" if track.kind == "audio" else "video"
        for clip in track.clips:
            asset = by_id[clip.asset_id]
            if asset.kind != expected and not (expected == "video" and asset.kind == "image"):
                raise HTTPException(422, f"{track.kind.title()} tracks can only contain {expected} media.")
            if clip.source_end > asset.duration_seconds + 0.05:
                raise HTTPException(422, "A clip's source range exceeds the verified media duration.")
    row.timeline = dumps(req.model_dump())
    row.updated_at = datetime.now(UTC)
    db.commit()
    return _project_dict(db, row)


@router.get("/projects/{project_id}/assets/{asset_id}/stream-url")
def asset_stream_url(project_id: str, asset_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = _project(db, user, project_id)
    asset = (
        db.query(NexoraAsset).filter(NexoraAsset.id == asset_id, NexoraAsset.project_id == row.id, NexoraAsset.user_id == user.id).first()
    )
    if asset is None:
        raise HTTPException(404, "Media asset not found.")
    expires = int(time.time()) + PREVIEW_URL_SECONDS
    payload = f"{user.id}:{row.id}:{asset.id}:{expires}".encode()
    signature = hmac.new(settings.jwt_secret.encode(), payload, hashlib.sha256).hexdigest()
    return {
        "url": f"/api/nexora/projects/{row.id}/assets/{asset.id}/stream?expires={expires}&signature={signature}",
        "expires_at": expires,
    }


@router.get("/projects/{project_id}/assets/{asset_id}/stream")
def stream_asset(project_id: str, asset_id: str, expires: int, signature: str, db: Session = Depends(get_db)):
    asset = db.query(NexoraAsset).filter(NexoraAsset.id == asset_id, NexoraAsset.project_id == project_id).first()
    if asset is None:
        raise HTTPException(404, "Media asset not found.")
    if expires < int(time.time()) or expires > int(time.time()) + PREVIEW_URL_SECONDS:
        raise HTTPException(403, "Media URL has expired; request a new preview URL.")
    payload = f"{asset.user_id}:{project_id}:{asset.id}:{expires}".encode()
    expected = hmac.new(settings.jwt_secret.encode(), payload, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(signature, expected):
        raise HTTPException(403, "Invalid media URL.")
    path = _project_dir(asset.user_id, project_id) / asset.storage_name
    if not path.is_file():
        raise HTTPException(404, "Media file is missing from storage.")
    light = _asset_file(asset, ".proxy.mp4")
    if light.is_file():
        return FileResponse(light, media_type="video/mp4", filename=f"{asset.id}.mp4", content_disposition_type="inline")
    return FileResponse(path, media_type=asset.mime_type, filename=asset.original_name, content_disposition_type="inline")


# ------------------------------------------------------------------ automatic tools
class ClipRange(BaseModel):
    id: str = Field(max_length=80)
    asset_id: str = Field(max_length=36)
    source_start: float = Field(ge=0, le=MAX_TIMELINE_SECONDS)
    source_end: float = Field(gt=0, le=MAX_TIMELINE_SECONDS)


class AutoIn(BaseModel):
    tool: Literal["silence", "highlight", "captions"]
    clips: list[ClipRange] = Field(min_length=1, max_length=100)
    seconds: float = Field(30, ge=5, le=180)
    pause: float = Field(0.5, ge=0.2, le=3)


class VoiceIn(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    language: Literal["en", "hi", "hinglish"] = "en"
    voice: Literal["female", "male"] = "female"


class ExportIn(BaseModel):
    quality: Literal["high", "draft"] = "high"


@router.get("/options")
def options(user: User = Depends(current_user)):
    return {"ffmpeg": bool(media.ffmpeg_exe()), "captions": speech.stt_configured(), "max_upload_mb": settings.nexora_max_upload_mb}


@router.post("/projects/{project_id}/auto")
async def auto_tool(project_id: str, req: AutoIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Suggest an edit. Nothing is saved: the editor applies the answer as one step that can be undone.
    silence/highlight -> {ranges: [{clip_id, source_start, source_end}]}; captions -> {captions: {clip_id: [...]}}."""
    row = _project(db, user, project_id)
    ids = {c.asset_id for c in req.clips}
    assets = {a.id: a for a in db.query(NexoraAsset).filter(NexoraAsset.project_id == row.id, NexoraAsset.id.in_(ids))}
    folder = _project_dir(user.id, row.id)
    ranges: list[dict] = []
    captions: dict[str, list[dict]] = {}
    scored: list[tuple] = []
    levels: dict[tuple, object] = {}
    removed = 0.0
    try:
        for order, clip in enumerate(req.clips):
            asset = assets.get(clip.asset_id)
            if asset is None:
                raise HTTPException(404, "Media asset not found.")
            end = min(clip.source_end, asset.duration_seconds)
            whole = {"clip_id": clip.id, "source_start": clip.source_start, "source_end": end}
            path = folder / asset.storage_name
            if asset.kind == "image":
                if req.tool == "silence":
                    ranges.append(whole)
                continue
            if req.tool == "captions":
                captions[clip.id] = await engine.listen(path, clip.source_start, end)
                continue
            key = (asset.id, clip.source_start, end)
            if key not in levels:
                try:
                    levels[key] = await asyncio.to_thread(engine.loudness, path, clip.source_start, end)
                except SocialError:
                    levels[key] = None  # a silent clip has no pauses to cut
            level = levels[key]
            if req.tool == "silence":
                parts = [] if level is None else engine.loud_ranges(level, clip.source_start, end, pause=req.pause)
                parts = parts or [(clip.source_start, end)]
                removed += end - clip.source_start - sum(b - a for a, b in parts)
                ranges += [{"clip_id": clip.id, "source_start": a, "source_end": b} for a, b in parts]
            elif level is not None:
                scored += [(score, order, a, b, clip.id)
                           for score, a, b in engine.best_ranges(level, clip.source_start, end, req.seconds)]
    except SocialError as exc:
        raise HTTPException(422, str(exc)) from exc
    if req.tool == "highlight":
        if not scored:
            raise HTTPException(422, "The highlight tool follows the sound, and these clips have none.")
        picked, total = [], 0.0
        for piece in sorted(scored, reverse=True):
            if total >= req.seconds - 0.5:
                break
            _, order, a, b, clip_id = piece
            b = min(b, a + req.seconds - total)
            picked.append((order, a, b, clip_id))
            total += b - a
        for _order, a, b, clip_id in sorted(picked):  # back in story order; neighbours become one clip
            last = ranges[-1] if ranges else None
            if last and last["clip_id"] == clip_id and abs(last["source_end"] - a) < 0.05:
                last["source_end"] = b
            else:
                ranges.append({"clip_id": clip_id, "source_start": a, "source_end": b})
    return {"ranges": ranges, "captions": captions, "removed_seconds": round(max(0.0, removed), 1)}


@router.post("/projects/{project_id}/voice", status_code=201)
async def add_voice(project_id: str, req: VoiceIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Speak a text into a new audio file of the project, with captions that follow the voice."""
    row = _project(db, user, project_id)
    asset_id = str(uuid.uuid4())
    # its own folder: the voice helper writes a temporary file with a fixed name
    work = _project_dir(user.id, row.id) / f"voice-{asset_id}"
    work.mkdir(parents=True)
    name = f"{asset_id}.mp3"
    try:
        seconds, captions = await engine.voice_over(req.text, req.language, req.voice, work / name)
        size = (work / name).stat().st_size
        (work / name).replace(work.parent / name)
    except SocialError as exc:
        raise HTTPException(422, str(exc)) from exc
    finally:
        shutil.rmtree(work, ignore_errors=True)
    title = "Voice: " + " ".join(req.text.split())[:40]
    asset = await _save_asset(db, row, asset_id, title, name, "audio", size, seconds, None, None, "audio/mpeg")
    return {"asset": asset, "captions": captions}


# ------------------------------------------------------------------ export
@router.post("/projects/{project_id}/export", status_code=202)
async def export_project(project_id: str, req: ExportIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Make the finished video from the saved timeline. It appears in the Video studio library with its progress."""
    row = _project(db, user, project_id)
    timeline = TimelineIn(**loads(row.timeline, {"version": 1, "fps": 30, "tracks": []})).model_dump()
    folder = _project_dir(user.id, row.id)
    assets = {a.id: {"id": a.id, "name": a.original_name, "storage_name": a.storage_name, "kind": a.kind,
                     "voice": a.original_name.startswith("Voice: ")}
              for a in db.query(NexoraAsset).filter(NexoraAsset.project_id == row.id)}
    timeline["brand"] = service.brand_dict(service.get_brand(db, user.id))
    fast, aspect = req.quality == "draft", row.aspect_ratio
    try:
        engine.check(timeline)
        shape = {"16:9": "wide", "1:1": "square"}.get(aspect, "vertical")
        said = engine.spoken(timeline)
        out = video.new_row(db, user.id, row.title + (" (draft)" if fast else ""), {
            "origin": "nexora", "format": shape, "project_id": row.id,
            "scenes": [{"headline": "", "say": said[:video.MAX_SCRIPT_CHARS], "media_id": ""}] if said else []})

        async def work(session: Session, m) -> None:
            await engine.render(session, m, folder, assets, timeline, aspect, fast)

        video._start(db, out, work, "Starting")
    except SocialError as exc:
        raise HTTPException(422, str(exc)) from exc
    return video.video_dict(db, out)
