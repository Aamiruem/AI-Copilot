"""Creator Studio API: channel profile, opportunity scans, content packages, voiceover, thumbnail, approval."""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..creator import studio
from ..creator.studio import CreatorError
from ..db import get_db
from ..models import CreatorPackage, CreatorReport, User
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
    language: str = Field("en", pattern=r"^[a-z]{2}(-[A-Z]{2})?$")
    region: str = Field("IN", pattern=r"^[A-Za-z]{2}$")
    tone: str = Field("", max_length=200)
    address_as: str = Field("Sir", max_length=40)
    voice: str = Field("professional", max_length=30)
    daily: bool = True


class ScanIn(BaseModel):
    niche: str = Field("", max_length=200)


class PackageIn(BaseModel):
    topic: str = Field(min_length=2, max_length=200)
    report_id: str | None = None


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


@router.get("/packages")
def packages(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = (db.query(CreatorPackage).filter(CreatorPackage.user_id == user.id)
            .order_by(CreatorPackage.created_at.desc()).limit(100).all())
    return {"packages": [studio.package_dict(db, p, full=False) for p in rows]}


@router.post("/packages")
async def new_package(req: PackageIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _limit(write_limiter, user)
    opp = None
    if req.report_id:
        r = db.get(CreatorReport, req.report_id)
        if r is None or r.user_id != user.id:
            raise HTTPException(404, "Report not found.")
        opp = next((o for o in studio.report_dict(r)["opportunities"] if o["topic"] == req.topic), None)
    try:
        p = await studio.create_package(db, user.id, req.topic, opp)
    except CreatorError as exc:
        raise _err(exc) from exc
    record(db, "creator.package", p.topic, user.email, user.id)
    return studio.package_dict(db, p)


@router.get("/packages/{pid}")
def get_package(pid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return studio.package_dict(db, _pkg(db, user, pid))


@router.patch("/packages/{pid}")
def edit_package(pid: str, req: PackageEdit, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        p = studio.update_package(db, _pkg(db, user, pid), req.model_dump(exclude_none=True))
    except CreatorError as exc:
        raise _err(exc) from exc
    return studio.package_dict(db, p)


@router.delete("/packages/{pid}")
def delete_package(pid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    studio.delete_package(db, _pkg(db, user, pid))
    return {"ok": True}


@router.post("/packages/{pid}/voiceover")
async def voiceover(pid: str, req: VoiceIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _limit(write_limiter, user)
    try:
        p = await studio.make_voiceover(db, _pkg(db, user, pid), req.persona)
    except CreatorError as exc:
        raise _err(exc) from exc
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
    try:
        p = studio.make_thumbnail(db, _pkg(db, user, pid), req.model_dump(exclude_none=True))
    except CreatorError as exc:
        raise _err(exc) from exc
    return studio.package_dict(db, p)


@router.post("/packages/{pid}/approve")
def approve(pid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _pkg(db, user, pid)
    try:
        posts = studio.approve(db, p, actor=user.email)
    except CreatorError as exc:
        raise _err(exc) from exc
    record(db, "creator.approve", f"{p.topic}: {len(posts)} draft(s)", user.email, user.id)
    return {**studio.package_dict(db, p), "drafts": [{"id": x.id, "platform": x.platform} for x in posts]}
