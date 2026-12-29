"""Social media studio API. All data is per workspace (the signed-in user's own accounts, posts and leads).

The only unauthenticated route is /public-media/{token}/..., which serves generated graphics by an unguessable
token: Instagram and Threads download images from a public URL when publishing.
"""
import csv
import io
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import SocialAccount, SocialActivity, SocialLead, SocialMedia, SocialPost, User
from ..security.auth import current_user
from ..security.rate_limit import RateLimiter
from ..social import content, graphics, rules, service, video
from ..social.service import SocialError

router = APIRouter(prefix="/api/social", tags=["social"])
ai_limiter = RateLimiter(20)  # model-backed endpoints, per user per minute


def _err(exc: Exception) -> HTTPException:
    return HTTPException(422, str(exc))


def _actor(user: User) -> str:
    return user.name or user.email


def _post(db: Session, user: User, post_id: str) -> SocialPost:
    p = db.get(SocialPost, post_id)
    if p is None or p.user_id != user.id:
        raise HTTPException(404, "Post not found")
    return p


def _account(db: Session, user: User, account_id: str) -> SocialAccount:
    a = db.get(SocialAccount, account_id)
    if a is None or a.user_id != user.id:
        raise HTTPException(404, "Account not found")
    return a


def _one(db: Session, p: SocialPost) -> dict:
    return service.posts_payload(db, [p])[0]


def _ai_rate(user: User) -> None:
    if not ai_limiter.allow(f"social:{user.id}"):
        raise HTTPException(429, "Too many AI requests: wait a minute.")


# ------------------------------------------------------------------ reference data
@router.get("/platforms")
def platforms(user: User = Depends(current_user)):
    return {"platforms": [{"id": p.id, "name": p.name, "max_chars": p.max_chars, "max_hashtags": p.max_hashtags,
                           "best_hashtags": list(p.best_hashtags), "needs_media": p.needs_media,
                           "video": p.id in rules.VIDEO, "video_seconds": rules.VIDEO.get(p.id, (0, 0))[0],
                           "media": list(p.media), "publish": p.publish, "verify": p.verify, "metrics": p.metrics,
                           "connect": list(p.connect), "docs": p.docs, "note": p.note, "weekly": p.weekly,
                           "times": list(p.times)} for p in rules.PLATFORMS.values()],
            "sizes": [{"id": k, "width": w, "height": h, "label": label} for k, (w, h, label) in graphics.SIZES.items()],
            "templates": list(graphics.TEMPLATES), "categories": list(rules.CATEGORIES), "modes": list(rules.MODES)}


@router.get("/overview")
def overview(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return service.overview(db, user.id)


@router.get("/hub")
def hub(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The ALTRON social room: channels, posts waiting for approval, upcoming posts, switches and results."""
    return service.hub(db, user.id)


# ------------------------------------------------------------------ brand + automation settings
class BrandIn(BaseModel):
    person_name: str | None = Field(default=None, max_length=120)
    company: str | None = Field(default=None, max_length=120)
    tagline: str | None = Field(default=None, max_length=200)
    roles: list[str] | None = None
    website: str | None = Field(default=None, max_length=300)
    links: dict[str, str] | None = None
    voice: str | None = Field(default=None, max_length=300)
    audience: str | None = Field(default=None, max_length=400)
    goals: list[str] | None = None
    pillars: list[str] | None = None
    services: list[str] | None = None
    facts: str | None = Field(default=None, max_length=4000)
    avoid: list[str] | None = None
    hashtags: list[str] | None = None
    cta: str | None = Field(default=None, max_length=300)
    colors: dict[str, str] | None = None
    logo_text: str | None = Field(default=None, max_length=3)


@router.get("/brand")
def get_brand(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return service.brand_dict(service.get_brand(db, user.id))


@router.put("/brand")
def put_brand(body: BrandIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return service.update_brand(db, user.id, body.model_dump(exclude_none=True))


class SettingsIn(BaseModel):
    mode: Literal["approval", "semi", "autopilot"] | None = None
    auto_categories: list[str] | None = None
    frequency: dict[str, int] | None = None
    posting_times: dict[str, list[str]] | None = None
    utc_offset_minutes: int | None = None
    min_gap_minutes: int | None = None
    utm_tracking: bool | None = None
    autopilot_enabled: bool | None = None
    autopilot_time: str | None = None
    autopilot_ideas: int | None = None
    video_plan: dict[str, Any] | None = None


@router.get("/settings")
def get_settings(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return service.settings_dict(service.get_settings(db, user.id))


@router.put("/settings")
def put_settings(body: SettingsIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return service.update_settings(db, user.id, body.model_dump(exclude_none=True))
    except (SocialError, ValueError) as exc:
        raise _err(exc) from exc


class PublishingIn(BaseModel):
    paused: bool


@router.post("/publishing")
def set_publishing(body: PublishingIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Stop (or resume) all publishing for this workspace: scheduled posts, retries and Publish now."""
    from ..services.audit import record

    result = service.set_publishing_paused(db, user.id, body.paused, _actor(user))
    record(db, "social.publishing_stopped" if body.paused else "social.publishing_resumed", "", user.email, user.id)
    return result


# ------------------------------------------------------------------ accounts
class AccountIn(BaseModel):
    platform: str
    label: str = Field(default="", max_length=120)
    credentials: dict[str, str] = Field(default_factory=dict)


@router.get("/accounts")
def list_accounts(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(SocialAccount).filter(SocialAccount.user_id == user.id).order_by(SocialAccount.created_at).all()
    return [service.account_dict(a) for a in rows]


@router.post("/accounts", status_code=201)
async def connect(body: AccountIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        a = await service.connect_account(db, user.id, body.platform, body.credentials, body.label)
    except (SocialError, ValueError) as exc:
        raise _err(exc) from exc
    return service.account_dict(a)


@router.post("/accounts/{account_id}/check")
async def check(account_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return service.account_dict(await service.check_account(db, _account(db, user, account_id)))


class CredsIn(BaseModel):
    credentials: dict[str, str]


@router.put("/accounts/{account_id}/credentials")
async def update_credentials(account_id: str, body: CredsIn, user: User = Depends(current_user),
                             db: Session = Depends(get_db)):
    try:
        a = await service.update_account_credentials(db, _account(db, user, account_id), body.credentials)
    except SocialError as exc:
        raise _err(exc) from exc
    return service.account_dict(a)


@router.delete("/accounts/{account_id}", status_code=204)
def disconnect(account_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    service.disconnect(db, _account(db, user, account_id))


# ------------------------------------------------------------------ media library
class GraphicIn(BaseModel):
    size: str = "square"
    template: str = "headline"
    headline: str = Field(default="", max_length=160)
    subline: str = Field(default="", max_length=240)
    points: list[str] = Field(default_factory=list, max_length=8)
    label: str = Field(default="", max_length=28)
    kicker: str = Field(default="", max_length=28)
    cta: str = Field(default="", max_length=120)
    title: str = Field(default="", max_length=200)
    alt_text: str = Field(default="", max_length=1000)


@router.get("/media")
def list_media(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(SocialMedia).filter(SocialMedia.user_id == user.id, SocialMedia.kind != "video").order_by(
        SocialMedia.created_at.desc()).limit(200)
    return [service.media_dict(m) for m in rows]


@router.post("/media", status_code=201)
async def create_media(body: GraphicIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not body.headline.strip():
        raise HTTPException(422, "Enter a headline for the graphic.")
    spec = body.model_dump(include={"headline", "subline", "points", "label", "kicker", "cta"})
    try:
        m = service.create_media(db, user.id, size=body.size, template=body.template, spec=spec, title=body.title,
                                 alt_text=body.alt_text)
    except SocialError as exc:
        raise _err(exc) from exc
    return service.media_dict(m)


@router.post("/media/upload", status_code=201)
async def upload_media(file: UploadFile = File(...), alt_text: str = Form(default=""),
                       user: User = Depends(current_user), db: Session = Depends(get_db)):
    data = await file.read(8 * 1024 * 1024 + 1)
    try:
        m = service.upload_media(db, user.id, data, file.filename or "upload", alt_text)
    except SocialError as exc:
        raise _err(exc) from exc
    return service.media_dict(m)


class MediaPatch(BaseModel):
    alt_text: str = Field(default="", max_length=1000)
    title: str | None = Field(default=None, max_length=200)


@router.patch("/media/{media_id}")
def patch_media(media_id: str, body: MediaPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    m = db.get(SocialMedia, media_id)
    if m is None or m.user_id != user.id:
        raise HTTPException(404, "Graphic not found")
    m.alt_text = body.alt_text
    if body.title is not None:
        m.title = body.title
    db.commit()
    return service.media_dict(m)


@router.delete("/media/{media_id}", status_code=204)
def delete_media(media_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    m = db.get(SocialMedia, media_id)
    if m is None or m.user_id != user.id:
        raise HTTPException(404, "Graphic not found")
    if video.is_running(m.id):
        raise HTTPException(409, "This video is still being made: stop it first.")
    try:
        service.delete_media(db, m)
    except SocialError as exc:
        raise _err(exc) from exc


@router.get("/public-media/{token}/{name}")
def public_media(token: str, name: str, download: bool = False, db: Session = Depends(get_db)):
    m = db.query(SocialMedia).filter(SocialMedia.public_token == token).first()
    if m is None:
        raise HTTPException(404, "Not found")
    slides, pdf = service.media_paths(m)
    headers = {"Cache-Control": "public, max-age=86400", "X-Robots-Tag": "noindex"}
    if name == "carousel.pdf" and pdf and pdf.exists():
        return Response(pdf.read_bytes(), media_type="application/pdf", headers=headers)
    if name == "video.mp4":
        clip = service.video_file(m)
        if clip is None or not clip.is_file():
            raise HTTPException(404, "Not found")
        extra = {"Content-Disposition": f'attachment; filename="{m.id}.mp4"'} if download else {}
        return FileResponse(clip, media_type="video/mp4", headers={**headers, **extra})  # answers Range requests
    stem, _, ext = name.partition(".")
    if not stem.isdigit() or int(stem) >= len(slides) or ext not in {"png", "jpg"}:
        raise HTTPException(404, "Not found")
    path = slides[int(stem)]
    if not path.exists():
        raise HTTPException(404, "Not found")
    if ext == "jpg":
        return Response(service._jpeg(path.read_bytes(), limit=7_500_000), media_type="image/jpeg", headers=headers)
    return Response(path.read_bytes(), media_type="image/png", headers=headers)


# ------------------------------------------------------------------ video studio
class SceneIn(BaseModel):
    headline: str = Field(default="", max_length=200)
    say: str = Field(default="", max_length=2000)
    media_id: str = Field(default="", max_length=36)


class VideoIn(BaseModel):
    title: str = Field(default="", max_length=200)
    topic: str = Field(default="", max_length=400)
    format: str = "vertical"
    language: str = "en"
    voice: str = "female"
    captions: bool = True
    scenes: list[SceneIn] = Field(max_length=video.MAX_SCENES)


class ScriptIn(BaseModel):
    topic: str = Field(max_length=400)
    language: str = "en"
    seconds: int = Field(default=35, ge=15, le=180)
    notes: str = Field(default="", max_length=2000)


class ClipIn(BaseModel):
    start: float = Field(default=0, ge=0)
    end: float | None = Field(default=None, gt=0)
    format: str = "original"
    fit: str = "blur"
    speed: float = 1
    mute: bool = False
    text: str = Field(default="", max_length=120)
    logo: bool = False


class DailyIn(BaseModel):
    topic: str = Field(default="", max_length=300)


def _video(db: Session, user: User, media_id: str) -> SocialMedia:
    m = db.get(SocialMedia, media_id)
    if m is None or m.user_id != user.id or m.kind != "video":
        raise HTTPException(404, "Video not found")
    return m


@router.get("/videos")
def list_videos(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(SocialMedia).filter(SocialMedia.user_id == user.id, SocialMedia.kind == "video").order_by(
        SocialMedia.created_at.desc()).limit(100).all()
    return {"items": [video.video_dict(db, m) for m in rows], "options": video.options()}


@router.get("/videos/{media_id}")
def get_video(media_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return video.video_dict(db, _video(db, user, media_id))


@router.post("/videos/script")
async def video_script(body: ScriptIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _ai_rate(user)
    try:
        return await video.write_script(db, user.id, body.topic, language=body.language, seconds=body.seconds,
                                        notes=body.notes)
    except SocialError as exc:
        raise _err(exc) from exc


@router.post("/videos/daily", status_code=202)
async def video_daily(body: DailyIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Make a video now exactly the way the daily plan does it."""
    _ai_rate(user)
    try:
        return video.video_dict(db, video.run_daily(db, user.id, _actor(user), body.topic.strip()))
    except SocialError as exc:
        raise _err(exc) from exc


@router.post("/videos/upload", status_code=202)
async def video_upload(file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)):
    name = (file.filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    if not video.valid_upload_name(name):
        raise HTTPException(415, "Choose a video file: MP4, MOV, M4V, WebM, MKV or AVI.")
    limit = settings.social_video_max_mb
    partial = service.media_dir(user.id) / f"upload-{uuid.uuid4().hex}{Path(name).suffix.lower()}"
    try:
        size = 0
        with partial.open("wb") as out:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > limit * 1024 * 1024:
                    raise HTTPException(413, f"Videos can be at most {limit} MB.")
                out.write(chunk)
        return video.video_dict(db, await video.import_upload(db, user.id, partial, name))
    except SocialError as exc:
        raise _err(exc) from exc
    finally:
        partial.unlink(missing_ok=True)


@router.post("/videos", status_code=202)
async def create_video(body: VideoIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return video.video_dict(db, video.create(db, user.id, body.model_dump()))
    except SocialError as exc:
        raise _err(exc) from exc


@router.put("/videos/{media_id}", status_code=202)
async def update_video(media_id: str, body: VideoIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return video.video_dict(db, video.update(db, _video(db, user, media_id), body.model_dump()))
    except SocialError as exc:
        raise _err(exc) from exc


@router.post("/videos/{media_id}/edit", status_code=202)
async def edit_video(media_id: str, body: ClipIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return video.video_dict(db, video.edit_clip(db, _video(db, user, media_id), body.model_dump()))
    except SocialError as exc:
        raise _err(exc) from exc


@router.post("/videos/{media_id}/stop", status_code=202)
async def stop_video(media_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        video.stop(_video(db, user, media_id))
    except SocialError as exc:
        raise _err(exc) from exc
    return {"ok": True}


# ------------------------------------------------------------------ AI: research, generation, autopilot
class ResearchIn(BaseModel):
    topic: str = Field(default="", max_length=300)


@router.post("/research")
async def research(body: ResearchIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _ai_rate(user)
    return await content.research(db, user.id, body.topic.strip())


class GenerateIn(BaseModel):
    topic: str = Field(max_length=400)
    platforms: list[str]
    category: str = "educational"
    notes: str = Field(default="", max_length=2000)
    link: str = Field(default="", max_length=500)
    sources: list[dict[str, str]] = Field(default_factory=list)


@router.post("/generate")
async def generate(body: GenerateIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _ai_rate(user)
    try:
        return await content.generate(db, user.id, topic=body.topic, platforms=body.platforms, category=body.category,
                                      notes=body.notes, sources=body.sources, link=body.link)
    except SocialError as exc:
        raise _err(exc) from exc


class AutopilotIn(BaseModel):
    topic: str = Field(default="", max_length=300)
    platforms: list[str] = Field(default_factory=list, max_length=12)  # empty = every connected platform


@router.post("/autopilot/run")
async def autopilot(body: AutopilotIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _ai_rate(user)
    try:
        return await content.autopilot_run(db, user.id, actor=_actor(user), topic=body.topic.strip(),
                                          platforms=body.platforms)
    except SocialError as exc:
        raise _err(exc) from exc


# ------------------------------------------------------------------ posts
class VariantIn(BaseModel):
    platform: str
    caption: str = Field(default="", max_length=70000)
    hashtags: list[str] = Field(default_factory=list)
    link: str = Field(default="", max_length=500)
    alt_text: str = Field(default="", max_length=1000)
    account_id: str | None = None
    media_id: str | None = None
    extra: dict[str, Any] = Field(default_factory=dict)


class GroupIn(BaseModel):
    title: str = Field(max_length=200)
    category: str = "educational"
    media_id: str | None = None
    variants: list[VariantIn]
    sources: list[dict[str, str]] = Field(default_factory=list)
    submit: bool = False
    origin: Literal["manual", "ai"] = "manual"
    planned_at: datetime | None = None  # goes out at this time once approved


@router.post("/posts", status_code=201)
def create_posts(body: GroupIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        posts = service.create_group(db, user.id, title=body.title, category=body.category,
                                     variants=[v.model_dump() for v in body.variants], media_id=body.media_id,
                                     sources=body.sources, origin=body.origin, submit=body.submit, actor=_actor(user),
                                     planned_at=body.planned_at)
    except (SocialError, ValueError) as exc:
        raise _err(exc) from exc
    return service.posts_payload(db, posts)


class CheckIn(BaseModel):
    platform: str
    caption: str = ""
    hashtags: list[str] = Field(default_factory=list)
    link: str = ""
    alt_text: str = ""
    media_count: int = 0
    extra: dict[str, Any] = Field(default_factory=dict)
    media_id: str | None = None


@router.post("/check")
def check_text(body: CheckIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    m = db.get(SocialMedia, body.media_id) if body.media_id else None
    clip = service.media_dict(m) if m is not None and m.user_id == user.id and m.kind == "video" else None
    try:
        out = rules.validate(body.platform, body.caption, rules.normalize_hashtags(body.hashtags), body.link,
                             body.alt_text, body.media_count, body.extra, video=clip)
    except ValueError as exc:
        raise _err(exc) from exc
    brand = service.brand_dict(service.get_brand(db, user.id))
    out["risk_flags"] = rules.risk_flags(body.caption, brand.get("avoid"),
                                         [brand.get("website", ""), *brand.get("links", {}).values()])
    return out


@router.get("/posts")
def list_posts(status: str | None = None, platform: str | None = None, q: str | None = Query(default=None, max_length=200),
               group: str | None = None, category: str | None = None, limit: int = Query(default=100, le=500),
               offset: int = 0, user: User = Depends(current_user), db: Session = Depends(get_db)):
    query = db.query(SocialPost).filter(SocialPost.user_id == user.id)
    if status:
        query = query.filter(SocialPost.status.in_(status.split(",")))
    if platform:
        query = query.filter(SocialPost.platform == platform)
    if group:
        query = query.filter(SocialPost.group_id == group)
    if category:
        query = query.filter(SocialPost.category == category)
    if q:
        like = f"%{q.strip()}%"
        query = query.filter(or_(SocialPost.title.ilike(like), SocialPost.caption.ilike(like),
                                 SocialPost.platform_post_id.ilike(like), SocialPost.group_id.ilike(like)))
    total = query.count()
    rows = query.order_by(SocialPost.updated_at.desc()).offset(max(0, offset)).limit(limit).all()
    return {"total": total, "items": service.posts_payload(db, rows)}


@router.get("/posts/{post_id}")
def get_post(post_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _post(db, user, post_id)
    out = _one(db, p)
    out["activity"] = [service.activity_dict(x) for x in db.query(SocialActivity).filter(
        SocialActivity.post_id == p.id).order_by(SocialActivity.created_at.desc()).limit(50)]
    out["siblings"] = [{"id": s.id, "platform": s.platform, "status": s.status} for s in db.query(SocialPost).filter(
        SocialPost.group_id == p.group_id, SocialPost.id != p.id)]
    return out


class PostPatch(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    caption: str | None = Field(default=None, max_length=70000)
    hashtags: list[str] | None = None
    link: str | None = Field(default=None, max_length=500)
    alt_text: str | None = Field(default=None, max_length=1000)
    category: str | None = None
    account_id: str | None = None
    media_id: str | None = None
    extra: dict[str, Any] | None = None


@router.put("/posts/{post_id}")
def update_post(post_id: str, body: PostPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    data = body.model_dump(exclude_unset=True)
    try:
        p = service.update_post(db, _post(db, user, post_id), data, actor=_actor(user))
    except SocialError as exc:
        raise _err(exc) from exc
    return _one(db, p)


class ReasonIn(BaseModel):
    reason: str = Field(default="", max_length=500)


class ScheduleIn(BaseModel):
    at: datetime | None = None  # None = next free posting slot


class UrlIn(BaseModel):
    url: str = Field(default="", max_length=500)


class PublishIn(BaseModel):
    force: bool = False  # retry a post whose outcome was unknown (the person checked it is not on the platform)


@router.post("/posts/{post_id}/{action}")
async def post_action(post_id: str, action: str, body: dict[str, Any] | None = None, user: User = Depends(current_user),
                      db: Session = Depends(get_db)):
    p = _post(db, user, post_id)
    body = body or {}
    actor = _actor(user)
    try:
        if action == "submit":
            service.submit_post(db, p, actor=actor)
        elif action == "approve":
            service.approve(db, p, actor)
        elif action == "reject":
            service.reject(db, p, actor, ReasonIn(**body).reason)
        elif action == "schedule":
            at = ScheduleIn(**body).at
            service.schedule(db, p, at.replace(tzinfo=at.tzinfo or UTC) if at else None, actor=actor)
        elif action == "unschedule":
            service.unschedule(db, p)
        elif action == "publish":
            force = PublishIn(**body).force
            if service._video_of(db, p):
                await service.publish_soon(db, p, actor, force)
            else:
                await service.publish(db, p, actor=actor, force=force)
        elif action == "verify":
            p.verify_attempts = 0
            await service.verify(db, p)
        elif action == "confirm":
            service.confirm(db, p, actor, UrlIn(**body).url)
        elif action == "mark-published":
            await service.mark_published(db, p, UrlIn(**body).url, actor)
        elif action == "metrics":
            await service.refresh_metrics(db, p)
        elif action == "next-slot":
            return {"at": service.next_slot(db, p).isoformat()}
        else:
            raise HTTPException(404, "Unknown action")
    except SocialError as exc:
        raise _err(exc) from exc
    db.refresh(p)
    return _one(db, p)


@router.delete("/posts/{post_id}", status_code=204)
def delete_post(post_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        service.delete_post(db, _post(db, user, post_id))
    except SocialError as exc:
        raise _err(exc) from exc


# ------------------------------------------------------------------ calendar, analytics, reports, activity
@router.get("/calendar")
def calendar(start: datetime | None = None, end: datetime | None = None, user: User = Depends(current_user),
             db: Session = Depends(get_db)):
    now = datetime.now(UTC)
    start = (start or now - timedelta(days=7)).replace(tzinfo=(start.tzinfo if start else UTC) or UTC)
    end = (end or now + timedelta(days=35)).replace(tzinfo=(end.tzinfo if end else UTC) or UTC)
    if end - start > timedelta(days=100):
        raise HTTPException(422, "Ask for at most 100 days at a time.")
    return service.calendar(db, user.id, start, end)


@router.get("/analytics")
def analytics(days: int = Query(default=30, ge=1, le=365), user: User = Depends(current_user),
              db: Session = Depends(get_db)):
    return service.analytics(db, user.id, days)


@router.get("/report")
def report(period: Literal["week", "month"] = "week", user: User = Depends(current_user),
           db: Session = Depends(get_db)):
    return service.report(db, user.id, period)


@router.get("/report.csv")
def report_csv(days: int = Query(default=30, ge=1, le=365), user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    since = datetime.now(UTC) - timedelta(days=days)
    rows = db.query(SocialPost).filter(SocialPost.user_id == user.id, SocialPost.created_at >= since).order_by(
        SocialPost.created_at).all()
    out = io.StringIO()
    w = csv.writer(out)
    keys = ["impressions", "views", "reach", "likes", "comments", "shares", "reposts", "saves", "quotes", "clicks"]
    w.writerow(["content_id", "post_id", "title", "platform", "category", "status", "created", "scheduled",
                "published", "platform_post_id", "url", "verification", "error", *keys])
    for p in rows:
        d = service.post_dict(p)
        w.writerow([p.group_id, p.id, p.title, p.platform, p.category, d["status_label"], d["created_at"],
                    d["scheduled_at"] or "", d["published_at"] or "", p.platform_post_id, p.post_url,
                    d["verification"].get("method", ""), p.error[:200],
                    *[d["metrics"].get(k, "") for k in keys]])
    return Response(out.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="social-report-{days}d.csv"'})


@router.get("/activity")
def activity(limit: int = Query(default=100, le=500), level: str | None = None, post_id: str | None = None,
             user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = db.query(SocialActivity).filter(SocialActivity.user_id == user.id)
    if level:
        q = q.filter(SocialActivity.level == level)
    if post_id:
        q = q.filter(SocialActivity.post_id == post_id)
    return [service.activity_dict(x) for x in q.order_by(SocialActivity.created_at.desc()).limit(limit)]


# ------------------------------------------------------------------ leads
class LeadIn(BaseModel):
    name: str | None = Field(default=None, max_length=160)
    contact: str | None = Field(default=None, max_length=320)
    company: str | None = Field(default=None, max_length=160)
    platform: str | None = Field(default=None, max_length=20)
    source_post_id: str | None = None
    message: str | None = Field(default=None, max_length=5000)
    status: str | None = None
    sensitive: bool | None = None
    notes: str | None = Field(default=None, max_length=5000)
    reply_draft: str | None = Field(default=None, max_length=5000)


def _lead(db: Session, user: User, lead_id: str) -> SocialLead:
    x = db.get(SocialLead, lead_id)
    if x is None or x.user_id != user.id:
        raise HTTPException(404, "Lead not found")
    return x


@router.get("/leads")
def list_leads(status: str | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = db.query(SocialLead).filter(SocialLead.user_id == user.id)
    if status:
        q = q.filter(SocialLead.status == status)
    return [service.lead_dict(x) for x in q.order_by(SocialLead.created_at.desc()).limit(500)]


@router.post("/leads", status_code=201)
def create_lead(body: LeadIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not (body.name or body.contact):
        raise HTTPException(422, "Enter a name or a contact.")
    try:
        return service.lead_dict(service.save_lead(db, user.id, body.model_dump(exclude_unset=True)))
    except SocialError as exc:
        raise _err(exc) from exc


@router.put("/leads/{lead_id}")
def update_lead(lead_id: str, body: LeadIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return service.lead_dict(service.save_lead(db, user.id, body.model_dump(exclude_unset=True),
                                                   _lead(db, user, lead_id)))
    except SocialError as exc:
        raise _err(exc) from exc


@router.post("/leads/{lead_id}/draft-reply")
async def draft_reply(lead_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _ai_rate(user)
    try:
        return service.lead_dict(await service.draft_reply(db, _lead(db, user, lead_id)))
    except SocialError as exc:
        raise _err(exc) from exc


@router.delete("/leads/{lead_id}", status_code=204)
def delete_lead(lead_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(_lead(db, user, lead_id))
    db.commit()
