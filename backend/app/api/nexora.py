"""NEXORA projects, verified media imports, and persisted timeline edits."""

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

from ..config import settings
from ..creator import media
from ..db import get_db
from ..models import NexoraAsset, NexoraProject, User, dumps, iso, loads
from ..security.auth import current_user

router = APIRouter(prefix="/api/nexora", tags=["nexora"])
VIDEO_EXTENSIONS = {".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v"}
AUDIO_EXTENSIONS = {".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg"}
MAX_UPLOAD_BYTES = settings.nexora_max_upload_mb * 1024 * 1024
MAX_TRACKS = 16
MAX_CLIPS_PER_TRACK = 500
MAX_TIMELINE_SECONDS = 24 * 60 * 60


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


class TimelineIn(BaseModel):
    version: Literal[1] = 1
    fps: int = Field(ge=1, le=120)
    tracks: list[TrackIn] = Field(default_factory=list, max_length=MAX_TRACKS)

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
    if suffix not in VIDEO_EXTENSIONS | AUDIO_EXTENSIONS:
        raise HTTPException(415, "Choose a supported video or audio file.")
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

    asset = NexoraAsset(
        id=asset_id,
        project_id=row.id,
        user_id=user.id,
        original_name=original_name[:255],
        storage_name=storage_name,
        mime_type=guessed_mime,
        kind=kind,
        size_bytes=total,
        duration_seconds=float(duration),
        width=info.get("width"),
        height=info.get("height"),
    )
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
            if asset.kind != expected:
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
    expires = int(time.time()) + 300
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
    if expires < int(time.time()) or expires > int(time.time()) + 300:
        raise HTTPException(403, "Media URL has expired; request a new preview URL.")
    payload = f"{asset.user_id}:{project_id}:{asset.id}:{expires}".encode()
    expected = hmac.new(settings.jwt_secret.encode(), payload, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(signature, expected):
        raise HTTPException(403, "Invalid media URL.")
    path = _project_dir(asset.user_id, project_id) / asset.storage_name
    if not path.is_file():
        raise HTTPException(404, "Media file is missing from storage.")
    return FileResponse(path, media_type=asset.mime_type, filename=asset.original_name, content_disposition_type="inline")
