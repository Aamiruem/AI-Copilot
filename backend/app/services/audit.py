"""Append-only audit trail."""
from sqlalchemy.orm import Session

from ..models import AuditEvent, iso


def record(db: Session, event: str, detail: str = "", actor: str = "system", user_id: str | None = None) -> None:
    db.add(AuditEvent(event=event, detail=detail[:4000], actor=actor[:100], user_id=user_id))
    db.commit()


def as_dict(e: AuditEvent) -> dict:
    return {"id": e.id, "event": e.event, "actor": e.actor, "detail": e.detail, "created_at": iso(e.created_at)}
