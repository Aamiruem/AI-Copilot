"""My public profile: the user's portfolio site, GitHub and LeetCode in one place, refreshed daily."""
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import OwnerProfile, User
from ..security.auth import current_user
from ..services import profile_sync
from ..services.audit import record
from ..tools.base import ToolError

router = APIRouter(prefix="/api/me/profile", tags=["profile"])


class ProfileSettings(BaseModel):
    site_url: str = Field("", max_length=500)
    github_user: str = Field("", max_length=80, pattern=r"^[A-Za-z0-9-]*$")
    leetcode_user: str = Field("", max_length=80, pattern=r"^[A-Za-z0-9_.-]*$")
    daily: bool = True
    share_with_jarvis: bool = True


def _get(db: Session, user: User, create: bool = False) -> OwnerProfile | None:
    p = db.get(OwnerProfile, user.id)
    if p is None and create:
        p = OwnerProfile(user_id=user.id, created_at=datetime.now(UTC), updated_at=datetime.now(UTC))
        db.add(p)
    return p


@router.get("")
def get_profile(user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _get(db, user)
    if p is None:
        return {"configured": False, "site_url": "", "github_user": "", "leetcode_user": "", "daily": True,
                "share_with_jarvis": True, "data": {}, "changes": [], "status": {}, "last_synced": None,
                "next_refresh": None, "memory": ""}
    return {"configured": True, **profile_sync.to_dict(p)}


@router.put("")
async def save_profile(req: ProfileSettings, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        url = profile_sync.validate_url(req.site_url)
    except ToolError as exc:
        raise HTTPException(400, f"Portfolio URL: {exc}") from exc
    if not (url or req.github_user or req.leetcode_user):
        raise HTTPException(400, "Add your portfolio site URL (or a GitHub / LeetCode username).")
    p = _get(db, user, create=True)
    changed_sources = (p.site_url, p.github_user, p.leetcode_user) != (url, req.github_user, req.leetcode_user)
    p.site_url, p.github_user, p.leetcode_user = url, req.github_user.strip(), req.leetcode_user.strip()
    p.daily, p.share_with_jarvis = req.daily, req.share_with_jarvis
    p.updated_at = datetime.now(UTC)
    if changed_sources:  # a different person/site: start the change history afresh
        p.data, p.changes, p.last_synced = "{}", "[]", None
    db.commit()
    record(db, "profile.settings", f"site={url}; github={p.github_user}; leetcode={p.leetcode_user}; daily={p.daily}",
           actor=user.email, user_id=user.id)
    result = await profile_sync.refresh(db, p)
    return {"configured": True, **profile_sync.to_dict(p), "result": result}


@router.post("/refresh")
async def refresh_now(user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _get(db, user)
    if p is None:
        raise HTTPException(404, "Set up your profile first.")
    result = await profile_sync.refresh(db, p)
    return {"configured": True, **profile_sync.to_dict(p), "result": result}


@router.delete("")
def remove_profile(user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _get(db, user)
    if p is not None:
        p.share_with_jarvis = False
        profile_sync._sync_memory(db, p, {})
        db.delete(p)
        db.commit()
        record(db, "profile.removed", "", actor=user.email, user_id=user.id)
    return {"ok": True}
