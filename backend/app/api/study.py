"""Study tools: flashcards and quizzes from a topic, a knowledge-base document, or pasted text."""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import KnowledgeDoc, User
from ..security.auth import current_user
from ..security.rate_limit import RateLimiter
from ..services import study
from ..services.audit import record

router = APIRouter(prefix="/api/study", tags=["study"])
limiter = RateLimiter(12)


class StudyIn(BaseModel):
    kind: Literal["flashcards", "quiz"]
    topic: str = Field(default="", max_length=200)
    doc_id: str | None = Field(default=None, max_length=36)
    text: str = Field(default="", max_length=60000)
    count: int = Field(default=10, ge=3, le=25)

    @model_validator(mode="after")
    def one_source(self):
        if not (self.topic.strip() or self.doc_id or self.text.strip()):
            raise ValueError("Give a topic, a document or some text.")
        return self


@router.post("/generate")
async def generate(req: StudyIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not limiter.allow(f"study:{user.id}"):
        raise HTTPException(429, "Too many requests this minute.")
    url = ""
    try:
        if req.doc_id:
            doc = db.get(KnowledgeDoc, req.doc_id)
            if doc is None or doc.user_id != user.id:
                raise HTTPException(404, "Document not found.")
            title, text, source = doc.title, doc.content or "", "document"
        elif req.text.strip():
            title, text, source = (req.topic.strip() or "Your notes"), req.text, "text"
        else:
            title, text, url = await study.wikipedia_text(req.topic.strip())
            source = "wikipedia"
        items, engine, model = await study.generate(req.kind, text, req.count, title)
    except study.StudyError as exc:
        raise HTTPException(422, str(exc)) from exc
    record(db, f"study.{req.kind}", f"{source}: {title[:120]} ({len(items)})", user.email, user.id)
    key = "cards" if req.kind == "flashcards" else "questions"
    return {"kind": req.kind, "title": title, "source": source, "url": url, "engine": engine, "model": model,
            key: items}
