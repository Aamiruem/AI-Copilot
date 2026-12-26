"""VisionX API: detection records, verification decisions with human review, statistics, CSV export and retention.

Detection itself runs in the browser (MediaPipe EfficientDet on the user's device), so camera pictures never leave it
unless the user turned snapshots on. Every query is scoped to the signed-in user.
"""
import csv
import io
from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import User, VisionCheck, VisionRecord, VisionSettings, dumps, iso, loads
from ..security.auth import current_user
from ..security.rate_limit import RateLimiter
from ..services import visionx as rules
from ..services.audit import record as audit

router = APIRouter(prefix="/api/visionx", tags=["visionx"])
write_limiter = RateLimiter(120)
LABEL = r"^[\w .\-]{1,40}$"
SNAPSHOT_MAX = 300_000  # characters of a data URL (~220 kB JPEG)


class ObjectIn(BaseModel):
    label: str = Field(pattern=LABEL)
    score: float = Field(ge=0, le=1)
    box: list[float] = Field(default_factory=list, max_length=4)
    id: int | None = None


class RecordIn(BaseModel):
    source: Literal["image", "video", "camera"] = "image"
    name: str = Field(default="", max_length=160)
    model: str = Field(default="", max_length=40)
    objects: list[ObjectIn] = Field(default_factory=list, max_length=200)
    counts: dict[str, int] = Field(default_factory=dict)
    avg_confidence: float = Field(default=0, ge=0, le=1)
    detect_ms: float = Field(default=0, ge=0, le=60_000)
    fps: float = Field(default=0, ge=0, le=240)
    frames: int = Field(default=1, ge=1, le=10_000_000)
    width: int = Field(default=0, ge=0, le=20_000)
    height: int = Field(default=0, ge=0, le=20_000)
    snapshot: str = Field(default="", max_length=SNAPSHOT_MAX)


class FrameObj(BaseModel):
    label: str = Field(pattern=LABEL)
    score: float = Field(ge=0, le=1)


class ExpectIn(BaseModel):
    label: str = Field(pattern=LABEL)
    min: int = Field(default=1, ge=0, le=500)
    max: int | None = Field(default=None, ge=0, le=500)


class QualityIn(BaseModel):
    sharpness: float | None = Field(default=None, ge=0, le=1)
    brightness: float | None = Field(default=None, ge=0, le=1)


class CheckIn(BaseModel):
    name: str = Field(default="", max_length=160)
    source: Literal["image", "video", "camera"] = "image"
    expected: list[ExpectIn] = Field(default_factory=list, max_length=20)
    strict: bool = False
    min_score: float = Field(default=0.5, ge=0.1, le=0.99)
    frames: list[list[FrameObj]] = Field(min_length=1, max_length=120)
    similarity: float | None = Field(default=None, ge=0, le=1)
    quality: QualityIn = Field(default_factory=QualityIn)


class ReviewIn(BaseModel):
    decision: Literal["approved", "rejected"]
    note: str = Field(default="", max_length=500)


class SettingsIn(BaseModel):
    retention_days: int = Field(ge=1, le=365)
    keep_snapshots: bool = False


def _limit(user: User) -> None:
    if not write_limiter.allow(user.id):
        raise HTTPException(429, "Too many saves in a minute. Slow down a little.")


def _settings(db: Session, user: User) -> VisionSettings:
    row = db.get(VisionSettings, user.id)
    if row is None:
        row = VisionSettings(user_id=user.id, retention_days=30, keep_snapshots=False)
        db.add(row)
        db.commit()
    return row


def _purge(db: Session, user: User, days: int) -> int:
    """Delete this user's results older than the retention period. Returns how many rows went."""
    cutoff = datetime.now(UTC) - timedelta(days=days)
    gone = 0
    for model in (VisionRecord, VisionCheck):
        res = db.execute(delete(model).where(model.user_id == user.id, model.created_at < cutoff))
        gone += res.rowcount or 0
    db.commit()
    return gone


def record_dict(r: VisionRecord, snapshot: bool = False) -> dict:
    out = {"id": r.id, "source": r.source, "name": r.name, "model": r.model, "objects": loads(r.objects, []),
           "counts": loads(r.counts, {}), "total": r.total, "avg_confidence": r.avg_confidence, "detect_ms": r.detect_ms,
           "fps": r.fps, "frames": r.frames, "width": r.width, "height": r.height, "has_snapshot": bool(r.snapshot),
           "created_at": iso(r.created_at)}
    if snapshot:
        out["snapshot"] = r.snapshot
    return out


def check_dict(c: VisionCheck) -> dict:
    return {"id": c.id, "name": c.name, "source": c.source, "expected": loads(c.expected, []), "strict": c.strict,
            "status": c.status, "confidence": c.confidence, "reasons": loads(c.reasons, []),
            "evidence": loads(c.evidence, {}), "review": c.review, "review_note": c.review_note,
            "reviewed_by": c.reviewed_by, "reviewed_at": iso(c.reviewed_at), "created_at": iso(c.created_at)}


def _since(days: int) -> datetime:
    return datetime.now(UTC) - timedelta(days=days)


# ------------------------------------------------------------------------------------------------ records
@router.post("/records", status_code=201)
def save_record(req: RecordIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _limit(user)
    cfg = _settings(db, user)
    snapshot = req.snapshot if cfg.keep_snapshots and req.snapshot.startswith("data:image/") else ""
    counts = {k[:40]: max(0, int(v)) for k, v in list(req.counts.items())[:100]}
    if not counts:
        counts = dict(Counter(o.label for o in req.objects))
    row = VisionRecord(user_id=user.id, source=req.source, name=req.name.strip()[:160], model=req.model,
                       objects=dumps([o.model_dump(exclude_none=True) for o in req.objects]), counts=dumps(counts),
                       total=sum(counts.values()), avg_confidence=round(req.avg_confidence, 4),
                       detect_ms=round(req.detect_ms, 2), fps=round(req.fps, 2), frames=req.frames, width=req.width,
                       height=req.height, snapshot=snapshot)
    db.add(row)
    db.commit()
    _purge(db, user, cfg.retention_days)
    return record_dict(row)


@router.get("/records")
def list_records(source: str = "", label: str = "", q: str = "", days: int = Query(30, ge=1, le=365),
                 limit: int = Query(50, ge=1, le=500), offset: int = Query(0, ge=0),
                 user: User = Depends(current_user), db: Session = Depends(get_db)):
    stmt = select(VisionRecord).where(VisionRecord.user_id == user.id, VisionRecord.created_at >= _since(days))
    if source in ("image", "video", "camera"):
        stmt = stmt.where(VisionRecord.source == source)
    if q.strip():
        stmt = stmt.where(VisionRecord.name.ilike(f"%{q.strip()[:80]}%"))
    if label.strip():  # counts is JSON {"label": n}; escape LIKE wildcards so "_" and "%" match literally
        safe = label.strip()[:40].replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        stmt = stmt.where(VisionRecord.counts.like(f'%"{safe}"%', escape="\\"))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(VisionRecord.created_at.desc()).offset(offset).limit(limit)).all()
    return {"total": total, "items": [record_dict(r) for r in rows]}


@router.get("/records/{record_id}")
def get_record(record_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.get(VisionRecord, record_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(404, "Result not found")
    return record_dict(row, snapshot=True)


@router.delete("/records/{record_id}")
def delete_record(record_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.get(VisionRecord, record_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(404, "Result not found")
    db.delete(row)
    db.commit()
    return {"ok": True}


# ------------------------------------------------------------------------------------------------ verification
@router.post("/checks", status_code=201)
def run_check(req: CheckIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _limit(user)
    if not req.expected and req.similarity is None:
        raise HTTPException(422, "Say which objects to expect, or add a reference image.")
    expected = [e.model_dump() for e in req.expected]
    for e in expected:
        if e["max"] is not None and e["max"] < e["min"]:
            raise HTTPException(422, f"For {e['label']}, the most allowed is lower than the fewest needed.")
    result = rules.decide([[o.model_dump() for o in f] for f in req.frames], expected, strict=req.strict,
                          min_score=req.min_score, similarity=req.similarity,
                          quality=req.quality.model_dump(exclude_none=True))
    row = VisionCheck(user_id=user.id, name=req.name.strip()[:160] or "Verification", source=req.source,
                      expected=dumps(expected), strict=req.strict, status=result["status"],
                      confidence=result["confidence"], reasons=dumps(result["reasons"]),
                      evidence=dumps(result["evidence"]))
    db.add(row)
    db.commit()
    audit(db, "vision.check", f"{row.name}: {row.status} ({row.confidence:.0%})", actor=user.email, user_id=user.id)
    _purge(db, user, _settings(db, user).retention_days)
    return check_dict(row)


@router.get("/checks")
def list_checks(status: str = "", pending: bool = False, days: int = Query(30, ge=1, le=365),
                limit: int = Query(50, ge=1, le=500), user: User = Depends(current_user), db: Session = Depends(get_db)):
    stmt = select(VisionCheck).where(VisionCheck.user_id == user.id, VisionCheck.created_at >= _since(days))
    if status in (rules.VERIFIED, rules.NOT_VERIFIED, rules.NEEDS_REVIEW):
        stmt = stmt.where(VisionCheck.status == status)
    if pending:
        stmt = stmt.where(VisionCheck.status == rules.NEEDS_REVIEW, VisionCheck.review == "")
    rows = db.scalars(stmt.order_by(VisionCheck.created_at.desc()).limit(limit)).all()
    return [check_dict(c) for c in rows]


@router.post("/checks/{check_id}/review")
def review_check(check_id: str, req: ReviewIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.get(VisionCheck, check_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(404, "Check not found")
    row.review, row.review_note = req.decision, req.note.strip()
    row.reviewed_by, row.reviewed_at = user.email, datetime.now(UTC)
    db.commit()
    audit(db, "vision.review", f"{row.name}: {row.status} -> {req.decision}. {row.review_note}".strip(),
          actor=user.email, user_id=user.id)
    return check_dict(row)


# ------------------------------------------------------------------------------------------------ analytics
@router.get("/stats")
def stats(days: int = Query(7, ge=1, le=365), user: User = Depends(current_user), db: Session = Depends(get_db)):
    since = _since(days)
    recs = db.scalars(select(VisionRecord).where(VisionRecord.user_id == user.id, VisionRecord.created_at >= since)).all()
    checks = db.scalars(select(VisionCheck).where(VisionCheck.user_id == user.id, VisionCheck.created_at >= since)).all()
    categories: Counter = Counter()
    sources: Counter = Counter()
    per_day: dict[str, dict] = {}
    for r in recs:
        categories.update(loads(r.counts, {}))
        sources[r.source] += 1
        day = (r.created_at if r.created_at.tzinfo else r.created_at.replace(tzinfo=UTC)).date().isoformat()
        slot = per_day.setdefault(day, {"date": day, "results": 0, "objects": 0, "checks": 0})
        slot["results"] += 1
        slot["objects"] += r.total
    for c in checks:
        day = (c.created_at if c.created_at.tzinfo else c.created_at.replace(tzinfo=UTC)).date().isoformat()
        per_day.setdefault(day, {"date": day, "results": 0, "objects": 0, "checks": 0})["checks"] += 1

    def avg(values: list[float]) -> float:
        return round(sum(values) / len(values), 3) if values else 0.0

    status = Counter(c.status for c in checks)
    return {
        "days": days,
        "results": len(recs),
        "objects": sum(r.total for r in recs),
        "avg_confidence": avg([r.avg_confidence for r in recs if r.total]),
        "avg_detect_ms": avg([r.detect_ms for r in recs if r.detect_ms]),
        "avg_fps": avg([r.fps for r in recs if r.fps]),
        "categories": dict(categories.most_common(12)),
        "sources": dict(sources),
        "per_day": sorted(per_day.values(), key=lambda d: d["date"]),
        "checks": {"total": len(checks), "verified": status[rules.VERIFIED], "not_verified": status[rules.NOT_VERIFIED],
                   "needs_review": status[rules.NEEDS_REVIEW],
                   "pending": sum(1 for c in checks if c.status == rules.NEEDS_REVIEW and not c.review)},
    }


@router.get("/export.csv")
def export_csv(kind: Literal["records", "checks"] = "records", days: int = Query(30, ge=1, le=365),
               user: User = Depends(current_user), db: Session = Depends(get_db)):
    buf = io.StringIO()
    out = csv.writer(buf)
    if kind == "records":
        out.writerow(["time", "source", "name", "objects", "counts", "avg_confidence", "detect_ms", "fps", "frames",
                      "width", "height", "model"])
        rows = db.scalars(select(VisionRecord).where(VisionRecord.user_id == user.id, VisionRecord.created_at >= _since(days))
                          .order_by(VisionRecord.created_at.desc())).all()
        for r in rows:
            counts = "; ".join(f"{k}={v}" for k, v in loads(r.counts, {}).items())
            out.writerow([iso(r.created_at), r.source, _cell(r.name), r.total, counts, r.avg_confidence, r.detect_ms,
                          r.fps, r.frames, r.width, r.height, r.model])
    else:
        out.writerow(["time", "name", "status", "confidence", "reasons", "review", "reviewed_by", "review_note"])
        rows = db.scalars(select(VisionCheck).where(VisionCheck.user_id == user.id, VisionCheck.created_at >= _since(days))
                          .order_by(VisionCheck.created_at.desc())).all()
        for c in rows:
            reasons = " | ".join(r["text"] for r in loads(c.reasons, []))
            out.writerow([iso(c.created_at), _cell(c.name), c.status, c.confidence, _cell(reasons), c.review,
                          c.reviewed_by, _cell(c.review_note)])
    name = f"visionx-{kind}-{datetime.now(UTC):%Y%m%d}.csv"
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="{name}"'})


def _cell(value: str) -> str:
    """Stop spreadsheet formula injection: a cell must not start with = + - @."""
    return "'" + value if value[:1] in ("=", "+", "-", "@") else value


# ------------------------------------------------------------------------------------------------ settings
@router.get("/settings")
def get_settings(user: User = Depends(current_user), db: Session = Depends(get_db)):
    cfg = _settings(db, user)
    return {"retention_days": cfg.retention_days, "keep_snapshots": cfg.keep_snapshots}


@router.put("/settings")
def put_settings(req: SettingsIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    cfg = _settings(db, user)
    cfg.retention_days, cfg.keep_snapshots, cfg.updated_at = req.retention_days, req.keep_snapshots, datetime.now(UTC)
    db.commit()
    removed = _purge(db, user, cfg.retention_days)
    if not cfg.keep_snapshots:
        for r in db.scalars(select(VisionRecord).where(VisionRecord.user_id == user.id, VisionRecord.snapshot != "")):
            r.snapshot = ""
        db.commit()
    audit(db, "vision.settings", f"keep {cfg.retention_days} days, snapshots {'on' if cfg.keep_snapshots else 'off'}",
          actor=user.email, user_id=user.id)
    return {"retention_days": cfg.retention_days, "keep_snapshots": cfg.keep_snapshots, "removed": removed}


@router.delete("/data")
def clear_all(user: User = Depends(current_user), db: Session = Depends(get_db)):
    gone = 0
    for model in (VisionRecord, VisionCheck):
        gone += db.execute(delete(model).where(model.user_id == user.id)).rowcount or 0
    db.commit()
    audit(db, "vision.clear", f"{gone} results deleted", actor=user.email, user_id=user.id)
    return {"removed": gone}
