"""Public website API (no sign-in): published blog posts, product facts and the contact form.
Admin API (content.manage): write/publish posts and work through the contact inbox."""
import hashlib
import re
import unicodedata
from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from .. import site_guides
from ..agents import AGENTS
from ..config import settings
from ..db import get_db
from ..models import BlogPost, ContactMessage, User, iso
from ..schemas import EMAIL_PATTERN
from ..security.rate_limit import RateLimiter
from ..security.rbac import require
from ..services.audit import record
from ..services.notifications import notify_admins
from ..tools import REGISTRY

router = APIRouter(prefix="/api", tags=["website"])
contact_limiter = RateLimiter(5)


def slugify(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:100] or "post"


def post_dict(p: BlogPost, full: bool = True) -> dict:
    d = {"id": p.id, "slug": p.slug, "title": p.title, "summary": p.summary,
         "tags": [t for t in p.tags.split(",") if t], "status": p.status, "author": p.author_name,
         "published_at": iso(p.published_at), "updated_at": iso(p.updated_at),
         "reading_minutes": max(1, round(len(p.body.split()) / 220))}
    if full:
        d["body"] = p.body
    return d


# ------------------------------------------------------------------ public
@router.get("/site/facts")
def facts():
    """Real numbers for the marketing pages (never hard-coded in the frontend)."""
    return {"name": settings.app_name, "version": settings.app_version, "agents": len(AGENTS), "tools": len(REGISTRY),
            "languages": ["English", "Hindi"],
            "agent_names": [a.name for a in AGENTS.values()]}


@router.get("/site/posts")
def public_posts(q: str = Query(default="", max_length=100), tag: str = Query(default="", max_length=40),
                 page: int = Query(default=1, ge=1, le=1000), page_size: int = Query(default=9, ge=1, le=50),
                 db: Session = Depends(get_db)):
    query = db.query(BlogPost).filter(BlogPost.status == "published")
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(BlogPost.title.ilike(like) | BlogPost.summary.ilike(like) | BlogPost.body.ilike(like))
    if tag.strip():
        query = query.filter(BlogPost.tags.ilike(f"%{tag.strip().lower()}%"))
    rows = query.order_by(BlogPost.published_at.desc()).limit(500).all()
    taken = {p.slug for p in db.query(BlogPost.slug).filter(BlogPost.status == "published")}
    items = [post_dict(p, full=False) for p in rows]
    items += [site_guides.guide_dict(g, full=False) for g in site_guides.GUIDES
              if g["slug"] not in taken and site_guides.matches(g, q, tag)]
    items.sort(key=lambda d: d["published_at"] or "", reverse=True)
    total = len(items)
    return {"items": items[(page - 1) * page_size:page * page_size], "total": total, "page": page,
            "pages": max(1, -(-total // page_size))}


@router.get("/site/posts/{slug}")
def public_post(slug: str, db: Session = Depends(get_db)):
    p = db.query(BlogPost).filter(BlogPost.slug == slug, BlogPost.status == "published").first()
    if p is not None:
        return post_dict(p)
    g = site_guides.find(slug)
    if g is None:
        raise HTTPException(404, "Post not found")
    return site_guides.guide_dict(g)


class ContactIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: str = Field(pattern=EMAIL_PATTERN, max_length=320)
    company: str = Field(default="", max_length=160)
    topic: Literal["general", "sales", "support", "partnership", "portfolio"] = "general"
    message: str = Field(min_length=10, max_length=5000)
    # the portfolio contact form (/projects) also sends a subject and the kind of project
    subject: str = Field(default="", max_length=200)
    project_type: str = Field(default="", max_length=60)
    website: str = Field(default="", max_length=200)  # honeypot: humans never see or fill this field


@router.post("/site/contact", status_code=201)
def contact(req: ContactIn, request: Request, db: Session = Depends(get_db)):
    ip = request.client.host if request.client else "unknown"
    if not contact_limiter.allow(f"contact:{ip}"):
        raise HTTPException(429, "Too many messages from your network. Please try again in a minute.")
    if req.website.strip():  # a bot filled the hidden field: accept silently, store nothing
        return {"ok": True}
    ip_hash = hashlib.sha256(f"{settings.jwt_secret}:{ip}".encode()).hexdigest()  # no raw IPs stored
    header = "".join(f"{label}: {value.strip()}\n" for label, value in
                     (("Subject", req.subject), ("Project type", req.project_type)) if value.strip())
    body = f"{header}\n{req.message.strip()}" if header else req.message.strip()
    msg = ContactMessage(name=req.name.strip(), email=req.email.strip().lower(), company=req.company.strip(),
                         topic=req.topic, message=body, ip_hash=ip_hash)
    db.add(msg)
    db.commit()
    notify_admins(db, "site.contact", f"New {req.topic} message from {msg.name}", msg.message[:280],
                  link="admin-content", permission="content.manage")
    return {"ok": True, "id": msg.id}


# ------------------------------------------------------------------ admin: posts
class PostIn(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    slug: str = Field(default="", max_length=120)
    summary: str = Field(default="", max_length=400)
    body: str = Field(default="", max_length=100_000)
    tags: list[str] = Field(default_factory=list, max_length=10)
    status: Literal["draft", "published"] = "draft"


def _apply(db: Session, p: BlogPost, req: PostIn, user: User) -> None:
    slug = slugify(req.slug or req.title)
    clash = db.query(BlogPost).filter(BlogPost.slug == slug, BlogPost.id != p.id).first()
    if clash:
        raise HTTPException(409, f"Another post already uses the address /blog/{slug}. Choose a different slug.")
    if req.status == "published" and len(req.body.strip()) < 50:
        raise HTTPException(422, "Write at least a short article (50+ characters) before publishing.")
    p.title, p.slug, p.summary, p.body = req.title.strip(), slug, req.summary.strip(), req.body
    p.tags = ",".join(dict.fromkeys(t.strip().lower()[:30] for t in req.tags if t.strip()))
    if req.status == "published" and p.status != "published":
        p.published_at = datetime.now(UTC)
    p.status, p.updated_at = req.status, datetime.now(UTC)
    p.author_id, p.author_name = p.author_id or user.id, p.author_name or user.name or user.email.split("@")[0]


@router.get("/admin/posts")
def admin_posts(user: User = Depends(require("content.manage")), db: Session = Depends(get_db)):
    return [post_dict(p, full=False) for p in db.query(BlogPost).order_by(BlogPost.updated_at.desc()).limit(500)]


@router.get("/admin/posts/{post_id}")
def admin_post(post_id: str, user: User = Depends(require("content.manage")), db: Session = Depends(get_db)):
    p = db.get(BlogPost, post_id)
    if p is None:
        raise HTTPException(404, "Post not found")
    return post_dict(p)


@router.post("/admin/posts", status_code=201)
def create_post(req: PostIn, user: User = Depends(require("content.manage")), db: Session = Depends(get_db)):
    p = BlogPost(title="", slug="")
    _apply(db, p, req, user)
    db.add(p)
    db.commit()
    record(db, "content.post_created", f"post={p.id}; status={p.status}", actor=user.email, user_id=user.id)
    return post_dict(p)


@router.put("/admin/posts/{post_id}")
def update_post(post_id: str, req: PostIn, user: User = Depends(require("content.manage")),
                db: Session = Depends(get_db)):
    p = db.get(BlogPost, post_id)
    if p is None:
        raise HTTPException(404, "Post not found")
    _apply(db, p, req, user)
    db.commit()
    record(db, "content.post_updated", f"post={p.id}; status={p.status}", actor=user.email, user_id=user.id)
    return post_dict(p)


@router.delete("/admin/posts/{post_id}")
def delete_post(post_id: str, user: User = Depends(require("content.manage")), db: Session = Depends(get_db)):
    p = db.get(BlogPost, post_id)
    if p is None:
        raise HTTPException(404, "Post not found")
    db.delete(p)
    db.commit()
    record(db, "content.post_deleted", f"post={post_id}", actor=user.email, user_id=user.id)
    return {"deleted": post_id}


# ------------------------------------------------------------------ admin: contact inbox
@router.get("/admin/contact")
def admin_contact(status: str = Query(default="", max_length=12), page: int = Query(default=1, ge=1),
                  user: User = Depends(require("content.manage")), db: Session = Depends(get_db)):
    q = db.query(ContactMessage)
    if status:
        q = q.filter(ContactMessage.status == status)
    total = q.count()
    rows = q.order_by(ContactMessage.created_at.desc()).offset((page - 1) * 25).limit(25).all()
    counts = dict(db.query(ContactMessage.status, func.count(ContactMessage.id)).group_by(ContactMessage.status).all())
    return {"items": [{"id": m.id, "name": m.name, "email": m.email, "company": m.company, "topic": m.topic,
                       "message": m.message, "status": m.status, "created_at": iso(m.created_at)} for m in rows],
            "total": total, "page": page, "pages": max(1, -(-total // 25)), "counts": counts}


class ContactStatus(BaseModel):
    status: Literal["new", "read", "replied", "archived"]


@router.patch("/admin/contact/{message_id}")
def contact_status(message_id: str, req: ContactStatus, user: User = Depends(require("content.manage")),
                   db: Session = Depends(get_db)):
    m = db.get(ContactMessage, message_id)
    if m is None:
        raise HTTPException(404, "Message not found")
    m.status = req.status
    db.commit()
    return {"id": m.id, "status": m.status}


@router.delete("/admin/contact/{message_id}")
def contact_delete(message_id: str, user: User = Depends(require("content.manage")), db: Session = Depends(get_db)):
    m = db.get(ContactMessage, message_id)
    if m is None:
        raise HTTPException(404, "Message not found")
    db.delete(m)
    db.commit()
    record(db, "content.contact_deleted", f"message={message_id}", actor=user.email, user_id=user.id)
    return {"deleted": message_id}
