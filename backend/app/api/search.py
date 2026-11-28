"""Universal search endpoint (instant results for the command bar and the search page)."""
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import User
from ..security.auth import current_user
from ..services import search as search_service

router = APIRouter(prefix="/api", tags=["search"])


@router.get("/search")
async def search(q: str = Query(min_length=1, max_length=300), types: str = Query(default="", max_length=200),
                 status: str = Query(default="", max_length=20), tz: int = Query(default=0, ge=-840, le=840),
                 limit: int = Query(default=6, ge=1, le=25), user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    kinds = [t.strip() for t in types.split(",") if t.strip()] or None
    return await search_service.search(db, user, q, types=kinds, status=status or None, tz_offset_minutes=tz,
                                       limit=limit)
