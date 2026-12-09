"""Creator Studio API: channel profile, opportunity scans, content packages, voiceover, thumbnail, approval."""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..creator import media, pipeline, policy, studio
from ..creator.studio import CreatorError
from ..db import get_db
from ..models import CreatorPackage, CreatorReport, User, dumps
from ..security.auth import current_user
from ..services.audit import record
from ..security.rate_limit import RateLimiter

router = APIRouter(prefix="/api/creator", tags=["creator"])
scan_limiter = RateLimiter(6)  # each scan makes ~25-50 requests to public APIs
write_limiter = RateLimiter(10)


def _err(exc: CreatorError) -> HTTPException:
    return HTTPException(exc.status, str(exc))


class ProfileIn(BaseModel):
    niche: str = Field("", max_length=200)
    audience: str = Field("", max_length=500)
    pillars: list[str] = Field(default_factory=list, max_length=8)
    channel_url: str = Field("", max_length=300)
    language: str = Field("en", pattern=r"^(en|hi|hinglish)$")
    region: str = Field("IN", pattern=r"^[A-Za-z]{2}$")
    tone: str = Field("", max_length=200)
    address_as: str = Field("Sir", max_length=40)
    voice: str = Field("professional", max_length=30)
    daily: bool = True
    instagram_niche: str = Field("", max_length=300)
    brand_style: str = Field("", max_length=300)


class ScanIn(BaseModel):
    niche: str = Field("", max_length=200)


class PackageIn(BaseModel):
    topic: str = Field(min_length=2, max_length=200)
    report_id: str | None = None
    language: str = Field("en", pattern=r"^(en|hi|hinglish)$")
    full: bool = False  # also make the voiceover, thumbnail and both videos
    instructions: str = Field("", max_length=2000)


class NotesIn(BaseModel):
    instructions: str = Field("", max_length=2000)


class ApproveIn(BaseModel):
    platforms: list[str] = Field(default_factory=lambda: ["youtube", "instagram"], max_length=2)


class RejectIn(BaseModel):
    reason: str = Field("", max_length=1000)


class VideoIn(BaseModel):
    kind: str = Field("long", pattern=r"^(long|short)$")


class PackageEdit(BaseModel):
    title: str | None = Field(None, max_length=200)
    hook: str | None = Field(None, max_length=3000)
    sections: list[dict] | None = Field(None, max_length=12)
    cta: str | None = Field(None, max_length=1000)
    description: str | None = Field(None, max_length=6000)
    tags: list[str] | None = Field(None, max_length=30)
    hashtags: list[str] | None = Field(None, max_length=20)
    thumbnail: dict | None = None
    short: dict | None = None
    reel: dict | None = None
    pinned_comment: str | None = Field(None, max_length=500)


class VoiceIn(BaseModel):
    persona: str = Field("", max_length=30)


class ThumbIn(BaseModel):
    headline: str | None = Field(None, max_length=60)
    subline: str | None = Field(None, max_length=80)
    label: str | None = Field(None, max_length=24)


class SetupIn(BaseModel):
    brand_name: str = Field("", max_length=120)
    platforms: list[str] = Field(default_factory=list, max_length=8)
    niche: str = Field("", max_length=200)
    pillars: list[str] = Field(default_factory=list, max_length=8)
    audience: str = Field("", max_length=500)
    language: str = Field("en", pattern=r"^(en|hi|hinglish)$")
    content_types: list[str] = Field(default_factory=list, max_length=10)
    visual_style: str = Field("both", pattern=r"^(generated|footage|both)$")
    voice: str = Field("professional", max_length=30)
    colors: dict[str, str] = Field(default_factory=dict)
    cadence: int = Field(3, ge=1, le=14)
    budget: str = Field("", max_length=40)
    publish_mode: str = Field("approve_each", pattern=r"^(approve_each|policy)$")
    tone: str | None = Field(None, max_length=200)
    brand_style: str | None = Field(None, max_length=300)
    instagram_niche: str | None = Field(None, max_length=300)
    channel_url: str | None = Field(None, max_length=300)


class PolicyIn(BaseModel):
    mode: str = Field("approve_each", pattern=r"^(approve_each|policy)$")
    platforms: list[str] | None = Field(None, max_length=4)
    max_per_day: int | None = Field(None, ge=1, le=5)
    min_quality: int | None = Field(None, ge=70, le=100)
    confirm: bool = False


def _limit(limiter: RateLimiter, user: User) -> None:
    if not limiter.allow(f"creator:{user.id}"):
        raise HTTPException(429, "Too many requests: wait a minute.")


def _pkg(db: Session, user: User, pid: str) -> CreatorPackage:
    p = db.get(CreatorPackage, pid)
    if p is None or p.user_id != user.id:
        raise HTTPException(404, "Package not found.")
    return p


@router.get("/status")
def creator_status(user: User = Depends(current_user)):
    return studio.status()


@router.get("/profile")
def get_profile(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return studio.profile_dict(studio.get_profile(db, user.id))


@router.put("/profile")
def put_profile(req: ProfileIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return studio.profile_dict(studio.update_profile(db, user.id, req.model_dump()))


@router.get("/setup")
def get_setup(user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = studio.get_profile(db, user.id)
    return {"setup": policy.setup_dict(p), "profile": studio.profile_dict(p),
            "options": {"platforms": policy.PLATFORMS, "content_types": policy.CONTENT_TYPES,
                        "visual_styles": policy.VISUAL_STYLES}}


@router.post("/setup")
def post_setup(req: SetupIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Save the guided-setup answers into the profile, the Social brand and posting frequency."""
    _limit(write_limiter, user)
    try:
        out = policy.apply_setup(db, user.id, req.model_dump(), user.email)
    except CreatorError as exc:
        raise _err(exc) from exc
    record(db, "creator.setup", ", ".join(out["setup"]["platforms"]), user.email, user.id)
    return out


@router.get("/policy")
def get_policy(user: User = Depends(current_user), db: Session = Depends(get_db)):
    from ..social import service as social

    s = social.settings_dict(social.get_settings(db, user.id))
    return {"policy": policy.policy_dict(studio.get_profile(db, user.id)),
            "publishing": {k: s[k] for k in ("publishing_paused", "paused_at", "paused_by", "mode")},
            "sensitive": [{"code": c, "label": label} for c, label, _ in policy.SENSITIVE]}


@router.put("/policy")
def put_policy(req: PolicyIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        out = policy.update_policy(db, user.id, req.model_dump(), user.email)
    except CreatorError as exc:
        raise _err(exc) from exc
    record(db, "creator.policy", f"{out['mode']}: {', '.join(out['platforms'])}, max {out['max_per_day']}/day, "
                                 f"QA >= {out['min_quality']}", user.email, user.id)
    return out


@router.post("/emergency-stop")
def emergency_stop(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """STOP ALL AUTOMATIONS: publishing off, Social autopilot off, running packages pause after their step."""
    out = policy.emergency_stop(db, user.id, user.email)
    record(db, "creator.emergency_stop", out["summary"], user.email, user.id)
    return out


@router.get("/status-report")
def status_report(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"text": policy.spoken_status(db, user.id)}


@router.get("/calendar")
def get_calendar(days: int = 28, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return policy.calendar(db, user.id, days)


@router.get("/command")
def command(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return policy.command_center(db, user.id)


@router.post("/scan")
async def scan(req: ScanIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _limit(scan_limiter, user)
    try:
        r = await studio.discover(db, user.id, req.niche)
    except CreatorError as exc:
        raise _err(exc) from exc
    record(db, "creator.scan", r.niche, user.email, user.id)
    return studio.report_dict(r)


@router.get("/reports")
def reports(limit: int = 10, user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = (db.query(CreatorReport).filter(CreatorReport.user_id == user.id)
            .order_by(CreatorReport.created_at.desc()).limit(max(1, min(limit, 50))).all())
    return {"reports": [studio.report_dict(r) for r in rows]}


@router.get("/reports/latest")
def latest(user: User = Depends(current_user), db: Session = Depends(get_db)):
    r = (db.query(CreatorReport).filter(CreatorReport.user_id == user.id)
         .order_by(CreatorReport.created_at.desc()).first())
    return {"report": studio.report_dict(r) if r else None}


@router.get("/overview")
def overview(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return pipeline.overview(db, user.id)


@router.get("/packages")
def packages(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = (db.query(CreatorPackage).filter(CreatorPackage.user_id == user.id)
            .order_by(CreatorPackage.created_at.desc()).limit(100).all())
    return {"packages": [studio.package_dict(db, pipeline.refresh_stale(db, p), full=False) for p in rows],
            "labels": pipeline.LABELS}


@router.post("/packages", status_code=202)
async def new_package(req: PackageIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Starts the orchestrated pipeline in the background; poll GET /packages/{id} for its stage."""
    _limit(write_limiter, user)
    opp = None
    if req.report_id:
        r = db.get(CreatorReport, req.report_id)
        if r is None or r.user_id != user.id:
            raise HTTPException(404, "Report not found.")
        opp = next((o for o in studio.report_dict(r)["opportunities"] if o["topic"] == req.topic), None)
    try:
        p = pipeline.start(db, user.id, req.topic, language=req.language, full=req.full, opportunity=opp,
                           instructions=req.instructions)
    except CreatorError as exc:
        raise _err(exc) from exc
    record(db, "creator.package", f"{p.topic} ({p.language}{', full' if p.full else ''})", user.email, user.id)
    return studio.package_dict(db, p)


@router.get("/packages/{pid}")
def get_package(pid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = pipeline.refresh_stale(db, _pkg(db, user, pid))
    return {**studio.package_dict(db, p), "running": pipeline.is_running(p.id)}


@router.patch("/packages/{pid}")
def edit_package(pid: str, req: PackageEdit, withdraw_approval: bool = False, user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    p = _pkg(db, user, pid)
    try:
        if p.stage == "approved" and withdraw_approval:
            pipeline.withdraw(db, p, user.email)
        p = studio.update_package(db, p, req.model_dump(exclude_none=True))
    except CreatorError as exc:
        raise _err(exc) from exc
    return studio.package_dict(db, p)


@router.delete("/packages/{pid}")
def delete_package(pid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _pkg(db, user, pid)
    if pipeline.is_running(p.id):
        raise HTTPException(409, "Cancel the package before deleting it.")
    studio.delete_package(db, p)
    return {"ok": True}


def _control(fn, pid: str, user: User, db: Session, *args):
    p = _pkg(db, user, pid)
    try:
        msg = fn(db, p, *args)
    except CreatorError as exc:
        raise _err(exc) from exc
    db.refresh(p)
    return {**studio.package_dict(db, p), "running": pipeline.is_running(p.id), "message": msg or ""}


@router.post("/packages/{pid}/pause")
def pause(pid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _control(pipeline.pause, pid, user, db)


@router.post("/packages/{pid}/resume")
async def resume(pid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _control(pipeline.resume, pid, user, db)


@router.post("/packages/{pid}/cancel")
async def cancel(pid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _control(pipeline.cancel, pid, user, db)


@router.post("/packages/{pid}/retry")
async def retry(pid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _limit(write_limiter, user)
    return _control(pipeline.retry, pid, user, db)


@router.post("/packages/{pid}/regenerate")
async def regenerate(pid: str, req: NotesIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _limit(write_limiter, user)
    return _control(pipeline.regenerate, pid, user, db, req.instructions, user.email)


def _assets_allowed(p: CreatorPackage) -> None:
    if pipeline.is_running(p.id):
        raise HTTPException(409, "The package is still being prepared.")
    if p.stage == "approved":
        raise HTTPException(409, "This version is approved: edit it (which withdraws the approval) to change media.")


def _requality(db: Session, p: CreatorPackage) -> None:
    from ..creator import quality
    from ..models import loads

    report = quality.quick(db, p, loads(p.quality, {}))
    p.quality = dumps(report)
    if p.stage in {"waiting_for_approval", "needs_revision"}:
        p.stage = "needs_revision" if report["status"] == "fail" else "waiting_for_approval"
    db.commit()


@router.post("/packages/{pid}/voiceover")
async def voiceover(pid: str, req: VoiceIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _limit(write_limiter, user)
    p = _pkg(db, user, pid)
    _assets_allowed(p)
    try:
        media.drop_videos(p, ("long",))  # the long video is timed to the old voice
        p = await studio.make_voiceover(db, p, req.persona)
    except CreatorError as exc:
        raise _err(exc) from exc
    _requality(db, p)
    return studio.package_dict(db, p)


@router.post("/packages/{pid}/video")
async def video(pid: str, req: VideoIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _limit(write_limiter, user)
    p = _pkg(db, user, pid)
    _assets_allowed(p)
    try:
        await media.render(db, p, req.kind)
    except CreatorError as exc:
        raise _err(exc) from exc
    _requality(db, p)
    record(db, "creator.video", f"{p.topic}: {req.kind}", user.email, user.id)
    return studio.package_dict(db, p)


@router.get("/packages/{pid}/video/{kind}.mp4")
def video_file(pid: str, kind: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _pkg(db, user, pid)
    try:
        path = media.video_path(p, kind)
    except CreatorError as exc:
        raise _err(exc) from exc
    return FileResponse(path, media_type="video/mp4", filename=f"{kind}-{p.id[:8]}.mp4")


@router.get("/packages/{pid}/policy")
def package_policy(pid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Why the publishing policy would (or would not) approve this package on its own."""
    return policy.evaluate(db, _pkg(db, user, pid))


@router.get("/packages/{pid}/approvals")
def approvals(pid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"approvals": pipeline.history(db, _pkg(db, user, pid))}


@router.post("/packages/{pid}/reject")
def reject(pid: str, req: RejectIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _pkg(db, user, pid)
    try:
        pipeline.reject(db, p, req.reason, user.email)
    except CreatorError as exc:
        raise _err(exc) from exc
    record(db, "creator.reject", p.topic, user.email, user.id)
    return studio.package_dict(db, p)


@router.get("/packages/{pid}/voiceover.mp3")
def voiceover_file(pid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _pkg(db, user, pid)
    try:
        path = studio.voice_file(p)
    except CreatorError as exc:
        raise _err(exc) from exc
    return FileResponse(path, media_type="audio/mpeg", filename=f"voiceover-{p.id[:8]}.mp3")


@router.get("/packages/{pid}/subtitles.srt")
def subtitles(pid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _pkg(db, user, pid)
    if not p.subtitles:
        raise HTTPException(404, "No subtitles yet: create the voiceover first.")
    return Response(p.subtitles, media_type="application/x-subrip",
                    headers={"Content-Disposition": f'attachment; filename="subtitles-{p.id[:8]}.srt"'})


@router.post("/packages/{pid}/thumbnail")
def thumbnail(pid: str, req: ThumbIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _limit(write_limiter, user)
    p = _pkg(db, user, pid)
    _assets_allowed(p)
    try:
        p = studio.make_thumbnail(db, p, req.model_dump(exclude_none=True))
    except CreatorError as exc:
        raise _err(exc) from exc
    _requality(db, p)
    return studio.package_dict(db, p)


@router.post("/packages/{pid}/approve")
def approve(pid: str, req: ApproveIn | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _pkg(db, user, pid)
    try:
        a, posts = pipeline.approve(db, p, (req or ApproveIn()).platforms, user.email)
    except CreatorError as exc:
        raise _err(exc) from exc
    record(db, "creator.approve", f"{p.topic} v{a.version}: {len(posts)} draft(s)", user.email, user.id)
    return {**studio.package_dict(db, p), "approval_id": a.id,
            "drafts": [{"id": x.id, "platform": x.platform} for x in posts]}
