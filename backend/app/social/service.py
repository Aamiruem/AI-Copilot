"""Social media studio: post lifecycle, approval routing, publishing, verification, metrics, calendar and leads.

Lifecycle of a post
  draft -> pending_approval -> approved -> scheduled -> publishing -> pending -> success
                                     \\-> rejected            \\-> failed (retried only when safe)
                                                              \\-> verification_required (a person decides)

Rules this module enforces
- A post is SUCCESS only after the platform confirmed it AND it was read back (or a person confirmed it, which is
  recorded as such). Sending the request is never treated as publishing.
- A post that already has a platform post ID is never published again (idempotency); a publish whose outcome is
  unknown (timeout on create) is never retried automatically.
- Risk-flagged content (prices, guarantees, claims, politics, personal data, news) always needs a human approval,
  whatever the automation mode.
- Retries are bounded (SOCIAL_MAX_RETRIES) and only for failures that are safe to retry.
- Metrics are stored exactly as the platform returned them; nothing is estimated.
"""
from __future__ import annotations

import asyncio
import io
import logging
import re
import secrets
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..config import settings
from ..db import SessionLocal
from ..models import (SocialAccount, SocialActivity, SocialBrand, SocialLead, SocialMedia, SocialMetric, SocialPost,
                      SocialSandboxPost, SocialSettings, User, dumps, iso, loads, now_utc)
from ..security.secrets import SecretsError, decrypt_map, encrypt_map
from ..services.events import bus
from ..services.notifications import notify
from . import connectors, graphics, rules, video_connectors
from .connectors import ConnectorError

log = logging.getLogger("copilot.social")

ACTIVE = {"scheduled", "publishing", "pending", "success", "verification_required"}
LIVE = {"success", "pending", "verification_required"}
STATUS_LABEL = {"success": "SUCCESS", "scheduled": "SCHEDULED", "pending": "PENDING", "failed": "FAILED",
                "verification_required": "VERIFICATION REQUIRED"}


class SocialError(ValueError):
    pass


def _aware(dt: datetime | None) -> datetime | None:
    return dt if dt is None or dt.tzinfo else dt.replace(tzinfo=UTC)


def _now() -> datetime:
    return datetime.now(UTC)


def activity(db: Session, user_id: str, event: str, detail: str = "", *, post_id: str | None = None,
             account_id: str | None = None, level: str = "info") -> None:
    db.add(SocialActivity(user_id=user_id, event=event, detail=detail[:2000], post_id=post_id, account_id=account_id,
                          level=level))
    db.commit()
    bus.publish(user_id, {"type": "social", "data": {"event": event, "post_id": post_id}})


# ===================================================================== brand and settings
# The owner's brand, entered for this installation. Seeded for the first (Super Admin) account only, and fully
# editable on the Brand page. It holds no achievements: the AI may only mention facts the owner adds there.
OWNER_BRAND = {
    "person_name": "Aamir Hussain Azad",
    "company": "Aivoryx Technologies",
    "tagline": "AI • Innovation • Intelligent Software",
    "roles": ["AI/ML Engineer", "Full-Stack Developer", "Software Developer", "AI Solutions Developer",
              "Technology Entrepreneur"],
    "website": "https://aamir-hussain-azad.vercel.app/",
    "links": {"Portfolio": "https://aamir-hussain-azad.vercel.app/", "GitHub": "https://github.com/Aamiruem",
              "LinkedIn": "https://www.linkedin.com/in/aamir-hussain-azad-62623924b/"},
    "voice": "Professional, knowledgeable, approachable, authentic and helpful. Specific, never hype.",
    "audience": "Founders, business owners and engineering teams who need AI/ML and software solutions; "
                "developers learning AI, Python and full-stack development.",
    "goals": ["Build a strong professional presence", "Promote AI/ML and software development",
              "Generate genuine business leads", "Increase brand awareness", "Attract clients and companies",
              "Grow an authentic audience"],
    "pillars": ["AI agents and LLMs", "RAG (retrieval-augmented generation)", "Machine learning in practice",
                "Python programming", "React and Next.js", "FastAPI and backend development",
                "DevOps and cloud", "Databases and SQL", "Data science and analytics",
                "AI automation for businesses"],
    "services": ["AI automation solutions", "Custom AI/ML solutions", "Full-stack web development",
                 "Software development", "Business digital transformation"],
    "facts": "",
    "avoid": ["politics", "religion"],
    "hashtags": ["AI", "MachineLearning"],
    "cta": "See my work: https://aamir-hussain-azad.vercel.app/",
    "colors": {"primary": "#6366F1", "secondary": "#06B6D4", "accent": "#F472B6", "background": "#0B1020",
               "text": "#F8FAFC"},
    "logo_text": "AX",
}
BRAND_LISTS = ("roles", "goals", "pillars", "services", "avoid", "hashtags")
BRAND_TEXT = ("person_name", "company", "tagline", "website", "voice", "audience", "facts", "cta", "logo_text")


def get_brand(db: Session, user_id: str) -> SocialBrand:
    b = db.get(SocialBrand, user_id)
    if b is None:
        user = db.get(User, user_id)
        seed = OWNER_BRAND if user is not None and user.role == "super_admin" else {}
        b = SocialBrand(user_id=user_id, colors=dumps(seed.get("colors") or graphics.DEFAULT_COLORS),
                        links=dumps(seed.get("links") or {}),
                        **{k: seed.get(k, "") for k in BRAND_TEXT},
                        **{k: dumps(seed.get(k, [])) for k in BRAND_LISTS})
        db.add(b)
        db.commit()
    return b


def brand_dict(b: SocialBrand) -> dict:
    out = {k: getattr(b, k) for k in BRAND_TEXT}
    out.update({k: loads(getattr(b, k), []) for k in BRAND_LISTS})
    out["links"] = loads(b.links, {})
    out["colors"] = {**graphics.DEFAULT_COLORS, **loads(b.colors, {})}
    out["updated_at"] = iso(b.updated_at)
    return out


def update_brand(db: Session, user_id: str, data: dict) -> dict:
    b = get_brand(db, user_id)
    for k in BRAND_TEXT:
        if k in data and data[k] is not None:
            setattr(b, k, str(data[k]).strip())
    for k in BRAND_LISTS:
        if k in data and data[k] is not None:
            items = [str(x).strip() for x in data[k] if str(x).strip()]
            setattr(b, k, dumps(rules.normalize_hashtags(items) if k == "hashtags" else items))
    if data.get("links") is not None:
        b.links = dumps({str(k).strip(): str(v).strip() for k, v in data["links"].items() if str(k).strip()})
    if data.get("colors") is not None:
        colors = {k: v for k, v in data["colors"].items() if re.fullmatch(r"#[0-9a-fA-F]{6}", str(v or ""))}
        b.colors = dumps({**graphics.DEFAULT_COLORS, **colors})
    b.updated_at = now_utc()
    db.commit()
    activity(db, user_id, "brand.updated", "Brand settings saved")
    return brand_dict(b)


def get_settings(db: Session, user_id: str) -> SocialSettings:
    s = db.get(SocialSettings, user_id)
    if s is None:
        s = SocialSettings(user_id=user_id,
                           frequency=dumps({p.id: p.weekly for p in rules.PLATFORMS.values() if p.id != "sandbox"}),
                           posting_times=dumps({p.id: list(p.times) for p in rules.PLATFORMS.values()}))
        db.add(s)
        db.commit()
    return s


DEFAULT_VIDEO_PLAN: dict[str, Any] = {"enabled": False, "time": "08:00", "platforms": [], "format": "vertical",
                                      "language": "en", "voice": "female", "seconds": 35, "topics": []}


def video_plan(s: SocialSettings) -> dict:
    """The daily video plan. Empty `platforms` means every connected platform that takes video."""
    return {**DEFAULT_VIDEO_PLAN, **{k: v for k, v in (loads(s.video_plan, {}) or {}).items()
                                     if k in DEFAULT_VIDEO_PLAN}}


def _clean_video_plan(old: dict, new: dict) -> dict:
    plan = {**old, **{k: v for k, v in new.items() if k in DEFAULT_VIDEO_PLAN and v is not None}}
    if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", str(plan["time"])):
        raise SocialError("The daily video time must look like 08:00.")
    choices = {"format": {"vertical", "square", "wide"}, "language": {"en", "hi", "hinglish"},
               "voice": {"female", "male", "none"}}
    for key, allowed in choices.items():
        if plan[key] not in allowed:
            raise SocialError(f"Unknown video {key}.")
    plan["enabled"] = bool(plan["enabled"])
    plan["seconds"] = max(15, min(int(plan["seconds"]), 180))
    plan["platforms"] = [p for p in dict.fromkeys(plan["platforms"]) if p in rules.VIDEO]
    plan["topics"] = [t for t in (" ".join(str(x).split())[:300] for x in plan["topics"]) if t][:60]
    return plan


def settings_dict(s: SocialSettings) -> dict:
    return {"mode": s.mode, "auto_categories": loads(s.auto_categories, []), "frequency": loads(s.frequency, {}),
            "posting_times": loads(s.posting_times, {}), "utc_offset_minutes": s.utc_offset_minutes,
            "min_gap_minutes": s.min_gap_minutes, "utm_tracking": s.utm_tracking,
            "autopilot_enabled": s.autopilot_enabled, "autopilot_time": s.autopilot_time,
            "autopilot_ideas": s.autopilot_ideas, "last_autopilot_at": iso(s.last_autopilot_at),
            "max_retries": settings.social_max_retries, "worker_seconds": settings.social_worker_seconds,
            "video_plan": video_plan(s), "last_video_at": iso(s.last_video_at),
            "publishing_paused": s.publishing_paused, "paused_at": iso(s.paused_at), "paused_by": s.paused_by}


def publishing_paused(db: Session, user_id: str) -> bool:
    s = db.get(SocialSettings, user_id)
    return bool(s and s.publishing_paused)


def set_publishing_paused(db: Session, user_id: str, paused: bool, actor: str = "you") -> dict:
    """The emergency stop: while paused nothing is sent to any platform (scheduled, retried or Publish now).
    Scheduled posts keep their place and go out at their next due check after publishing resumes."""
    s = get_settings(db, user_id)
    if s.publishing_paused != paused:
        s.publishing_paused = paused
        s.paused_at = _now() if paused else None
        s.paused_by = actor[:200] if paused else ""
        db.commit()
        waiting = db.query(SocialPost).filter(SocialPost.user_id == user_id, SocialPost.status == "scheduled").count()
        activity(db, user_id, "publishing.stopped" if paused else "publishing.resumed",
                 (f"All publishing stopped by {actor}. {waiting} scheduled post(s) are held." if paused else
                  f"Publishing resumed by {actor}. {waiting} scheduled post(s) will go out when due."),
                 level="warn" if paused else "info")
    return settings_dict(s)


def update_settings(db: Session, user_id: str, data: dict) -> dict:
    s = get_settings(db, user_id)
    if data.get("mode") is not None:
        if data["mode"] not in rules.MODES:
            raise SocialError("Mode must be approval, semi or autopilot.")
        s.mode = data["mode"]
    if data.get("auto_categories") is not None:
        s.auto_categories = dumps([c for c in data["auto_categories"] if c in rules.CATEGORIES])
    if data.get("frequency") is not None:
        s.frequency = dumps({k: max(0, min(int(v), 50)) for k, v in data["frequency"].items() if k in rules.PLATFORMS})
    if data.get("posting_times") is not None:
        times = {}
        for k, values in data["posting_times"].items():
            if k in rules.PLATFORMS:
                good = sorted({v for v in values if re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", str(v))})
                times[k] = good or list(rules.PLATFORMS[k].times)
        s.posting_times = dumps(times)
    for key, lo, hi in (("utc_offset_minutes", -720, 840), ("min_gap_minutes", 0, 1440), ("autopilot_ideas", 1, 5)):
        if data.get(key) is not None:
            setattr(s, key, max(lo, min(int(data[key]), hi)))
    for key in ("utm_tracking", "autopilot_enabled"):
        if data.get(key) is not None:
            setattr(s, key, bool(data[key]))
    if data.get("autopilot_time") is not None:
        if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", data["autopilot_time"]):
            raise SocialError("Autopilot time must look like 08:00.")
        s.autopilot_time = data["autopilot_time"]
    if data.get("video_plan") is not None:
        s.video_plan = dumps(_clean_video_plan(video_plan(s), data["video_plan"]))
    s.updated_at = now_utc()
    db.commit()
    activity(db, user_id, "settings.updated", f"Automation mode: {s.mode}")
    return settings_dict(s)


# ===================================================================== accounts
def account_dict(a: SocialAccount) -> dict:
    p = rules.PLATFORMS.get(a.platform)
    return {"id": a.id, "platform": a.platform, "platform_name": p.name if p else a.platform, "label": a.label,
            "handle": a.handle, "external_id": a.external_id, "profile_url": a.profile_url, "status": a.status,
            "token_expires_at": iso(a.token_expires_at), "last_checked_at": iso(a.last_checked_at),
            "last_error": a.last_error, "created_at": iso(a.created_at)}


def _creds(a: SocialAccount) -> dict:
    try:
        return decrypt_map(a.credentials)
    except SecretsError as exc:
        raise SocialError(str(exc)) from exc


def _save_creds(a: SocialAccount, creds: dict) -> None:
    a.credentials = encrypt_map({k: str(v) for k, v in creds.items() if v not in (None, "")})
    a.token_expires_at = None  # never keep the end date of an older token
    if creds.get("expires_at"):
        try:
            a.token_expires_at = datetime.fromisoformat(str(creds["expires_at"]))
        except ValueError:
            pass


def _clean_creds(creds: dict | None) -> dict:
    """What was pasted, without the quotes, line breaks or "Bearer" that often come along with a token."""
    out = {}
    for key, value in (creds or {}).items():
        v = str(value or "").strip()
        if key.endswith("token") or key in {"app_password", "client_secret"}:
            v = "".join(re.sub(r"(?i)^bearer\s+", "", v.strip("\"'")).split())
        if v:
            out[key] = v
    return out


async def _verify(platform: str, creds: dict) -> tuple[dict, dict]:
    """Ask the platform whose details these are. Returns the completed details and the account's profile."""
    con = connectors.CONNECTORS[platform]
    try:
        if con.get("prepare"):
            creds = await con["prepare"](creds)
        return creds, await con["profile"](creds)
    except ConnectorError as exc:
        raise SocialError(f"{rules.PLATFORMS[platform].name} did not accept these details: {exc}") from exc


async def connect_account(db: Session, user_id: str, platform: str, creds: dict, label: str = "") -> SocialAccount:
    p = rules.platform(platform)
    if not p.publish:
        raise SocialError(f"{p.name} cannot be connected for publishing here. {p.note}")
    creds = _clean_creds(creds)
    required = [f["key"] for f in p.connect if "optional" not in f["label"].lower()]
    missing = [k for k in required if not creds.get(k)]
    if missing:
        raise SocialError(f"Missing: {', '.join(missing)}.")
    if platform == "sandbox":
        name = creds.get("name") or "Sandbox"
        profile = {"handle": f"@{re.sub(r'[^a-z0-9]+', '', name.lower()) or 'sandbox'}", "label": name,
                   "external_id": "sandbox", "profile_url": ""}
    else:
        creds, profile = await _verify(platform, creds)
    a = None
    if platform != "sandbox" and profile.get("external_id"):
        # connecting the same account again repairs it, so its posts and schedule keep working
        a = (db.query(SocialAccount).filter_by(user_id=user_id, platform=platform, external_id=profile["external_id"])
             .order_by(SocialAccount.status == "disconnected", SocialAccount.created_at).first())
    if a is None:
        a = SocialAccount(user_id=user_id, platform=platform, external_id=profile.get("external_id", ""))
    a.label = label or a.label or profile.get("label") or p.name
    a.handle, a.profile_url = profile.get("handle", ""), profile.get("profile_url", "")
    a.status, a.last_error, a.last_checked_at = "connected", "", _now()
    _save_creds(a, creds)
    db.add(a)
    db.commit()
    activity(db, user_id, "account.connected", f"{p.name} {a.handle} connected and verified", account_id=a.id)
    return a


async def _with_token(db: Session, a: SocialAccount, call):
    """Run `call(creds)`; on an auth failure refresh the token once (when the platform supports it)."""
    creds = _creds(a)
    try:
        return await call(creds)
    except ConnectorError as exc:
        if exc.kind != "auth":
            raise
        refresh = connectors.CONNECTORS.get(a.platform, {}).get("refresh")
        if not refresh:
            _mark_expired(db, a, str(exc))
            raise
        try:
            creds = await refresh(creds)
        except ConnectorError as exc2:
            _mark_expired(db, a, str(exc2))
            raise exc2 from exc
        _save_creds(a, creds)
        a.status, a.last_error = "connected", ""
        db.commit()
        activity(db, a.user_id, "account.token_refreshed", f"{a.platform} token renewed", account_id=a.id)
        return await call(creds)


def _mark_expired(db: Session, a: SocialAccount, error: str) -> None:
    if a.status != "expired":
        a.status, a.last_error = "expired", error[:500]
        db.commit()
        activity(db, a.user_id, "account.expired", f"{a.platform} {a.handle}: {error}", account_id=a.id, level="error")
        notify(db, a.user_id, "social.account", f"Reconnect {rules.PLATFORMS[a.platform].name} {a.handle}",
               "The access token was rejected. Scheduled posts for this account will fail until you reconnect it.",
               link="social-accounts")


async def check_account(db: Session, a: SocialAccount) -> SocialAccount:
    if a.platform == "sandbox":
        a.status, a.last_error, a.last_checked_at = "connected", "", _now()
        db.commit()
        return a
    try:
        profile = await _with_token(db, a, connectors.CONNECTORS[a.platform]["profile"])
    except ConnectorError as exc:
        a.last_checked_at = _now()
        if a.status != "expired":
            a.status = "error"
        a.last_error = str(exc)[:500]
        db.commit()
        activity(db, a.user_id, "account.check_failed", f"{a.platform} {a.handle}: {exc}", account_id=a.id,
                 level="warn")
        return a
    a.handle = profile.get("handle") or a.handle
    a.profile_url = profile.get("profile_url") or a.profile_url
    a.status, a.last_error, a.last_checked_at = "connected", "", _now()
    db.commit()
    activity(db, a.user_id, "account.checked", f"{a.platform} {a.handle} is connected", account_id=a.id)
    return a


async def update_account_credentials(db: Session, a: SocialAccount, creds: dict) -> SocialAccount:
    """Replace the token. The new one is checked first, so a wrong paste never replaces a working token."""
    try:
        old = _creds(a)
    except SocialError:
        old = {}  # unreadable after a key change: the new details stand alone
    merged = {**old, **_clean_creds(creds)}
    merged.pop("expires_at", None)
    if not any(f["key"] == "access_token" for f in rules.PLATFORMS[a.platform].connect):
        merged.pop("access_token", None)  # made from the old details (YouTube): get a new one with the new details
    if a.platform != "sandbox":
        merged, profile = await _verify(a.platform, merged)
        if a.external_id and profile.get("external_id") and profile["external_id"] != a.external_id:
            raise SocialError(f"These details belong to {profile.get('handle') or 'another account'}, not "
                              f"{a.handle or 'this account'}. Use Connect to add it as a separate account.")
    _save_creds(a, merged)
    a.status, a.last_error, a.last_checked_at = "connected", "", _now()
    db.commit()
    return a


def disconnect(db: Session, a: SocialAccount) -> None:
    a.status, a.credentials = "disconnected", ""
    db.commit()
    affected = db.query(SocialPost).filter(SocialPost.account_id == a.id,
                                           SocialPost.status.in_(("scheduled", "approved"))).all()
    for p in affected:
        p.status, p.error = "approved", "The account was disconnected: choose another account or reconnect."
        p.scheduled_at = None
    db.commit()
    activity(db, a.user_id, "account.disconnected", f"{a.platform} {a.handle} disconnected; token deleted"
             + (f"; {len(affected)} scheduled post(s) unscheduled" if affected else ""), account_id=a.id, level="warn")


# ===================================================================== media library
def media_dir(user_id: str) -> Path:
    path = settings.workspace_path / "users" / user_id / ".social"
    path.mkdir(parents=True, exist_ok=True)
    return path


def media_dict(m: SocialMedia) -> dict:
    files = loads(m.files, [])
    slides = [f for f in files if f.endswith(".png") or f.endswith(".jpg")]
    base = f"/api/social/public-media/{m.public_token}"
    spec = loads(m.spec, {}) or {}
    rev = f"?v={spec['rev']}" if spec.get("rev") else ""  # a video made again must not come from the browser's cache
    return {"id": m.id, "kind": m.kind, "title": m.title, "template": m.template, "size": m.size, "width": m.width,
            "height": m.height, "alt_text": m.alt_text, "spec": spec, "bytes": m.bytes,
            "slides": [f"{base}/{i}.png{rev}" for i in range(len(slides))],
            "video": f"{base}/video.mp4{rev}" if any(f.endswith(".mp4") for f in files) else None,
            "seconds": spec.get("seconds") if m.kind == "video" else None,
            "pdf": f"{base}/carousel.pdf" if any(f.endswith(".pdf") for f in files) else None,
            "created_at": iso(m.created_at)}


def media_paths(m: SocialMedia) -> tuple[list[Path], Path | None]:
    folder = media_dir(m.user_id)
    files = loads(m.files, [])
    slides = [folder / f for f in files if not f.endswith((".pdf", ".mp4"))]
    pdf = next((folder / f for f in files if f.endswith(".pdf")), None)
    return slides, pdf


def video_file(m: SocialMedia | None) -> Path | None:
    """The finished MP4 of a video (None for pictures and for a video that is still being made)."""
    name = next((f for f in loads(m.files, []) if f.endswith(".mp4")), None) if m else None
    return media_dir(m.user_id) / name if name else None


def _video_of(db: Session, p: SocialPost) -> SocialMedia | None:
    m = db.get(SocialMedia, p.media_id) if p.media_id else None
    return m if m is not None and m.kind == "video" else None


def create_media(db: Session, user_id: str, *, size: str, template: str, spec: dict, title: str = "",
                 alt_text: str = "") -> SocialMedia:
    brand = brand_dict(get_brand(db, user_id))
    try:
        slides = graphics.render(size, template, spec, brand)
    except ValueError as exc:
        raise SocialError(str(exc)) from exc
    w, h, _ = graphics.SIZES[size]
    token = secrets.token_urlsafe(24)
    folder = media_dir(user_id)
    names, total = [], 0
    for i, img in enumerate(slides):
        data = graphics.png_bytes(img)
        name = f"{token}-{i}.png"
        (folder / name).write_bytes(data)
        names.append(name)
        total += len(data)
    if size == "carousel":
        pdf = graphics.pdf_bytes(slides)
        (folder / f"{token}.pdf").write_bytes(pdf)
        names.append(f"{token}.pdf")
        total += len(pdf)
    m = SocialMedia(user_id=user_id, kind="carousel" if size == "carousel" else "image", title=(title or
                    spec.get("headline") or "Graphic")[:200], template=template, size=size, width=w, height=h,
                    files=dumps(names), alt_text=alt_text or _default_alt(spec, brand), spec=dumps(spec),
                    public_token=token, bytes=total)
    db.add(m)
    db.commit()
    activity(db, user_id, "media.created", f"{graphics.SIZES[size][2]}: {m.title}")
    return m


def _default_alt(spec: dict, brand: dict) -> str:
    parts = [f"Graphic by {brand.get('company') or brand.get('person_name') or 'the author'}"]
    if spec.get("headline"):
        parts.append(f"with the headline \"{spec['headline']}\"")
    points = [p for p in spec.get("points") or [] if p]
    if points:
        parts.append("listing: " + "; ".join(points[:6]))
    elif spec.get("subline"):
        parts.append(f"and the line \"{spec['subline']}\"")
    return " ".join(parts) + "."


def upload_media(db: Session, user_id: str, data: bytes, filename: str, alt_text: str = "") -> SocialMedia:
    from PIL import Image, UnidentifiedImageError

    if len(data) > 8 * 1024 * 1024:
        raise SocialError("Images must be 8 MB or smaller.")
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, OSError) as exc:
        raise SocialError("That file is not a readable image (use PNG, JPEG or WebP).") from exc
    if img.width < 320 or img.height < 320:
        raise SocialError("The image is too small: at least 320 × 320 pixels.")
    img = img.convert("RGB")  # re-encoding drops EXIF data such as camera location
    if max(img.size) > 2400:
        img.thumbnail((2400, 2400))
    token = secrets.token_urlsafe(24)
    png = graphics.png_bytes(img)
    (media_dir(user_id) / f"{token}-0.png").write_bytes(png)
    m = SocialMedia(user_id=user_id, kind="upload", title=Path(filename or "upload").stem[:200], template="",
                    size="custom", width=img.width, height=img.height, files=dumps([f"{token}-0.png"]),
                    alt_text=alt_text, public_token=token, bytes=len(png))
    db.add(m)
    db.commit()
    activity(db, user_id, "media.uploaded", m.title)
    return m


def delete_media(db: Session, m: SocialMedia) -> None:
    in_use = db.query(SocialPost).filter(SocialPost.media_id == m.id, SocialPost.status.in_(ACTIVE)).count()
    if in_use:
        raise SocialError(f"This {'video' if m.kind == 'video' else 'graphic'} is used by a scheduled or "
                          "published post.")
    slides, pdf = media_paths(m)
    clip = video_file(m)
    source = (loads(m.spec, {}) or {}).get("source") if m.kind == "video" else None
    for f in [*slides, *([pdf] if pdf else []), *([clip] if clip else []),
              *([media_dir(m.user_id) / source] if source else [])]:
        f.unlink(missing_ok=True)
    db.delete(m)
    db.commit()


def _jpeg(data: bytes, limit: int = 950_000) -> bytes:
    from PIL import Image

    img = Image.open(io.BytesIO(data)).convert("RGB")
    quality = 90
    while True:
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=quality, optimize=True, progressive=True)
        if buf.tell() <= limit or quality <= 50:
            if buf.tell() <= limit:
                return buf.getvalue()
            img = img.resize((int(img.width * 0.8), int(img.height * 0.8)))
            quality = 85
            continue
        quality -= 8


# ===================================================================== posts
def post_dict(p: SocialPost, accounts: dict[str, SocialAccount] | None = None,
              media: dict[str, SocialMedia] | None = None) -> dict:
    acc = (accounts or {}).get(p.account_id) if p.account_id else None
    med = (media or {}).get(p.media_id) if p.media_id else None
    plat = rules.PLATFORMS.get(p.platform)
    return {"id": p.id, "group_id": p.group_id, "title": p.title, "platform": p.platform,
            "platform_name": plat.name if plat else p.platform, "account_id": p.account_id,
            "account": account_dict(acc) if acc else None, "category": p.category, "caption": p.caption,
            "hashtags": loads(p.hashtags, []), "link": p.link, "alt_text": p.alt_text, "extra": loads(p.extra, {}),
            "media_id": p.media_id, "media": media_dict(med) if med else None, "status": p.status,
            "status_label": STATUS_LABEL.get(p.status, p.status.replace("_", " ").title()),
            "risk_flags": loads(p.risk_flags, []), "checks": loads(p.checks, {}), "sources": loads(p.sources, []),
            "origin": p.origin, "scheduled_at": iso(p.scheduled_at), "published_at": iso(p.published_at),
            "platform_post_id": p.platform_post_id, "post_url": p.post_url, "verification": loads(p.verification, {}),
            "error": p.error, "attempts": p.attempts, "next_retry_at": iso(p.next_retry_at),
            "approved_by": p.approved_by, "approved_at": iso(p.approved_at), "metrics": loads(p.metrics, {}),
            "metrics_at": iso(p.metrics_at), "created_at": iso(p.created_at), "updated_at": iso(p.updated_at),
            # YouTube takes videos only: without one the person uploads by hand and pastes the URL
            "can_publish": bool(plat and plat.publish and (p.platform != "youtube" or (med and med.kind == "video"))),
            "final_text": loads(p.checks, {}).get("text", "")}


def posts_payload(db: Session, posts: list[SocialPost]) -> list[dict]:
    acc_ids = {p.account_id for p in posts if p.account_id}
    med_ids = {p.media_id for p in posts if p.media_id}
    accounts = {a.id: a for a in db.query(SocialAccount).filter(SocialAccount.id.in_(acc_ids))} if acc_ids else {}
    media = {m.id: m for m in db.query(SocialMedia).filter(SocialMedia.id.in_(med_ids))} if med_ids else {}
    return [post_dict(p, accounts, media) for p in posts]


def _media_count(db: Session, p: SocialPost) -> int:
    if not p.media_id:
        return 0
    m = db.get(SocialMedia, p.media_id)
    return len(media_paths(m)[0]) if m else 0


def run_checks(db: Session, p: SocialPost) -> dict:
    """Validate against platform rules, flag risks and block near-duplicates on the same account."""
    brand = brand_dict(get_brand(db, p.user_id))
    link = p.link
    s = get_settings(db, p.user_id)
    if link and s.utm_tracking and p.platform not in {"sandbox"}:
        link = rules.with_utm(link, p.platform, p.group_id[:8])
    clip = _video_of(db, p)
    spec = (loads(clip.spec, {}) or {}) if clip else {}
    result = rules.validate(p.platform, p.caption, loads(p.hashtags, []), link, p.alt_text, _media_count(db, p),
                            loads(p.extra, {}), video={"seconds": spec.get("seconds"), "bytes": clip.bytes,
                                                       "width": clip.width, "height": clip.height} if clip else None)
    if clip and video_file(clip) is None:
        result["errors"].append("The video is not ready yet.")
        result["ok"] = False
    if clip and p.platform == "telegram" and result["length"] > 1024:
        result["errors"].append(f"Telegram video captions can be at most 1024 characters ({result['length']} now).")
        result["ok"] = False
    # what the video says and shows is published too, so it gets the same risk check as the caption
    spoken = "\n".join(f"{x.get('headline', '')}\n{x.get('say', '')}" for x in spec.get("scenes") or [])
    allowed_contacts = [brand.get("website", ""), *brand.get("links", {}).values()]
    flags = rules.risk_flags(f"{p.title}\n{p.caption}\n{spoken}", brand.get("avoid"), allowed_contacts)
    if p.account_id:
        recent = db.query(SocialPost).filter(
            SocialPost.user_id == p.user_id, SocialPost.account_id == p.account_id, SocialPost.id != p.id,
            SocialPost.status.in_(ACTIVE), SocialPost.created_at >= _now() - timedelta(days=30)).all()
        for other in recent:
            if rules.similar(other.caption, p.caption) >= 0.85:
                result["errors"].append(f"Near-duplicate of \"{other.title or other.caption[:40]}\" on this account "
                                        "(last 30 days). Change the post or pick another account.")
                result["ok"] = False
                break
    if p.account_id:
        a = db.get(SocialAccount, p.account_id)
        if a is None or a.status == "disconnected":
            result["errors"].append("The selected account is disconnected.")
            result["ok"] = False
        elif a.platform != p.platform:
            result["errors"].append("The selected account belongs to another platform.")
            result["ok"] = False
        elif a.status == "expired":
            result["warnings"].append("The account's token expired: reconnect it before publishing.")
    elif rules.PLATFORMS[p.platform].publish:
        result["warnings"].append("No account selected yet.")
    result["link_with_tracking"] = link
    p.checks = dumps(result)
    p.risk_flags = dumps(flags)
    return result


def _fields(p: SocialPost, data: dict) -> None:
    if data.get("title") is not None:
        p.title = str(data["title"]).strip()[:200]
    if data.get("caption") is not None:
        p.caption = str(data["caption"]).strip()
    if data.get("hashtags") is not None:
        p.hashtags = dumps(rules.normalize_hashtags(data["hashtags"]))
    if data.get("link") is not None:
        p.link = str(data["link"]).strip()[:500]
    if data.get("alt_text") is not None:
        p.alt_text = str(data["alt_text"]).strip()
    if data.get("extra") is not None:
        p.extra = dumps({k: v for k, v in data["extra"].items() if k in {"pin_title", "video_title", "tags",
                                                                             "privacy", "made_for_kids"}})
    if data.get("category") is not None:
        if data["category"] not in rules.CATEGORIES:
            raise SocialError("Unknown category.")
        p.category = data["category"]
    if "media_id" in data:
        p.media_id = data["media_id"] or None
    if "account_id" in data:
        p.account_id = data["account_id"] or None
    if data.get("sources") is not None:
        p.sources = dumps([{"title": str(s.get("title", ""))[:200], "url": str(s.get("url", ""))[:500]}
                           for s in data["sources"] if s.get("url")][:10])


def _check_refs(db: Session, user_id: str, data: dict) -> None:
    if data.get("media_id"):
        m = db.get(SocialMedia, data["media_id"])
        if m is None or m.user_id != user_id:
            raise SocialError("Graphic not found.")
    if data.get("account_id"):
        a = db.get(SocialAccount, data["account_id"])
        if a is None or a.user_id != user_id:
            raise SocialError("Account not found.")


def create_group(db: Session, user_id: str, *, title: str, category: str, variants: list[dict], media_id: str | None,
                 sources: list[dict] | None = None, origin: str = "manual", submit: bool = False,
                 actor: str = "you", planned_at: datetime | None = None) -> list[SocialPost]:
    """One content idea -> one post per platform (each with its own caption), sharing a content ID."""
    if planned_at and _aware(planned_at) <= _now() + timedelta(minutes=1):
        raise SocialError("Pick a time in the future.")
    if not variants:
        raise SocialError("Choose at least one platform.")
    if category not in rules.CATEGORIES:
        raise SocialError("Unknown category.")
    group = secrets.token_hex(8)
    created = []
    for v in variants:
        rules.platform(v.get("platform", ""))
        data = {**v, "title": v.get("title") or title, "category": v.get("category") or category,
                "media_id": v.get("media_id") or media_id, "sources": sources or []}
        _check_refs(db, user_id, data)
        if not data.get("account_id"):
            data["account_id"] = _default_account(db, user_id, v["platform"])
        p = SocialPost(user_id=user_id, group_id=group, platform=v["platform"], origin=origin)
        _fields(p, data)
        p.scheduled_at = _aware(planned_at) if planned_at else None
        db.add(p)
        db.flush()
        run_checks(db, p)
        created.append(p)
    db.commit()
    activity(db, user_id, "content.created", f"\"{title}\" for {', '.join(p.platform for p in created)}"
             f" ({origin})", post_id=created[0].id)
    if submit:
        for p in created:
            submit_post(db, p, actor=actor)
    return created


def _default_account(db: Session, user_id: str, platform: str) -> str | None:
    a = db.query(SocialAccount).filter(SocialAccount.user_id == user_id, SocialAccount.platform == platform,
                                       SocialAccount.status == "connected").order_by(SocialAccount.created_at).first()
    return a.id if a else None


def update_post(db: Session, p: SocialPost, data: dict, actor: str = "you") -> SocialPost:
    if p.status not in rules.EDITABLE:
        raise SocialError(f"A post that is {p.status.replace('_', ' ')} can no longer be edited.")
    _check_refs(db, p.user_id, data)
    was = p.status
    _fields(p, data)
    run_checks(db, p)
    p.updated_at = now_utc()
    if was in {"approved", "scheduled"}:
        # edits after approval are re-routed: an auto-approved edit stays approved, otherwise a person re-approves
        p.approved_by, p.approved_at = "", None
        keep_time = p.scheduled_at
        p.status = "draft"
        db.commit()
        submit_post(db, p, actor=actor)
        if p.status == "approved" and keep_time:
            p.scheduled_at, p.status = keep_time, "scheduled"
    elif was in {"failed", "rejected"}:
        p.status, p.error = "draft", ""
    db.commit()
    activity(db, p.user_id, "post.edited", f"{p.platform}: {p.title}", post_id=p.id)
    return p


def _use_planned_time(db: Session, p: SocialPost, actor: str) -> None:
    """An approved post that already has a time is scheduled for it, under the same rules as scheduling by hand."""
    if not p.scheduled_at:
        return
    try:
        schedule(db, p, p.scheduled_at, actor=actor)
    except SocialError as exc:  # it stays approved, and says why it has no time
        p.scheduled_at, p.error = None, str(exc)
        db.commit()


def submit_post(db: Session, p: SocialPost, actor: str = "you") -> SocialPost:
    """Route by automation mode. Risk flags and failed checks always need a person."""
    if p.status not in {"draft", "rejected", "failed"}:
        raise SocialError("Only drafts can be submitted.")
    checks = run_checks(db, p)
    flags = loads(p.risk_flags, [])
    s = get_settings(db, p.user_id)
    auto_ok = checks["ok"] and not flags and (
        s.mode == "autopilot" or (s.mode == "semi" and p.category in loads(s.auto_categories, [])))
    if auto_ok:
        p.status, p.approved_by, p.approved_at = "approved", f"auto ({s.mode} mode)", _now()
        db.commit()
        _use_planned_time(db, p, actor)
        activity(db, p.user_id, "post.auto_approved", f"{p.platform}: {p.title} (mode {s.mode})", post_id=p.id)
    else:
        p.status = "pending_approval"
        db.commit()
        why = ("risk flags: " + ", ".join(f["code"] for f in flags)) if flags else (
            "checks failed" if not checks["ok"] else f"{s.mode} mode")
        activity(db, p.user_id, "post.awaiting_approval", f"{p.platform}: {p.title} ({why})", post_id=p.id)
        notify(db, p.user_id, "social.approval", f"Approve {rules.PLATFORMS[p.platform].name} post: {p.title}"[:200],
               f"Waiting for your approval ({why}).", link="social-posts")
    return p


def approve(db: Session, p: SocialPost, actor: str) -> SocialPost:
    if p.status != "pending_approval":
        raise SocialError("Only posts waiting for approval can be approved.")
    checks = run_checks(db, p)
    if not checks["ok"]:
        db.commit()
        raise SocialError("Fix these first: " + " ".join(checks["errors"]))
    p.status, p.approved_by, p.approved_at = "approved", actor, _now()
    db.commit()
    _use_planned_time(db, p, actor)
    activity(db, p.user_id, "post.approved", f"{p.platform}: {p.title} by {actor}", post_id=p.id)
    return p


def reject(db: Session, p: SocialPost, actor: str, reason: str = "") -> SocialPost:
    if p.status not in {"pending_approval", "approved", "scheduled"}:
        raise SocialError("This post cannot be rejected now.")
    p.status, p.error = "rejected", reason[:500]
    db.commit()
    activity(db, p.user_id, "post.rejected", f"{p.platform}: {p.title} by {actor}" + (f": {reason}" if reason else ""),
             post_id=p.id, level="warn")
    return p


def _local(dt: datetime, offset: int) -> datetime:
    return _aware(dt) + timedelta(minutes=offset)


def next_slot(db: Session, p: SocialPost, after: datetime | None = None) -> datetime:
    """The next configured posting time for this platform that keeps the minimum gap on the account."""
    s = get_settings(db, p.user_id)
    times = loads(s.posting_times, {}).get(p.platform) or list(rules.PLATFORMS[p.platform].times)
    start = max(after or _now(), _now()) + timedelta(minutes=5)
    taken = [_aware(x.scheduled_at) for x in db.query(SocialPost).filter(
        SocialPost.user_id == p.user_id, SocialPost.id != p.id, SocialPost.scheduled_at.is_not(None),
        SocialPost.status.in_(("scheduled", "publishing")),
        or_(SocialPost.account_id == p.account_id, SocialPost.platform == p.platform)).all()]
    gap = timedelta(minutes=s.min_gap_minutes)
    local_start = _local(start, s.utc_offset_minutes)
    for day in range(0, 60):
        date = (local_start + timedelta(days=day)).date()
        for t in sorted(times):
            hh, mm = (int(x) for x in t.split(":"))
            local = datetime(date.year, date.month, date.day, hh, mm, tzinfo=UTC)
            when = local - timedelta(minutes=s.utc_offset_minutes)
            if when < start:
                continue
            if all(abs(when - other) >= gap for other in taken):
                return when
    raise SocialError("No free posting slot in the next 60 days: add posting times or lower the minimum gap.")


def _needs_video(db: Session, p: SocialPost) -> None:
    if p.platform == "youtube" and _video_of(db, p) is None:
        raise SocialError("YouTube takes videos only: attach a video, or upload it yourself and use 'Mark as "
                          "published'.")


def schedule(db: Session, p: SocialPost, when: datetime | None, actor: str = "you") -> SocialPost:
    if p.status not in {"approved", "scheduled"}:
        raise SocialError("Approve the post before scheduling it.")
    if not rules.PLATFORMS[p.platform].publish:
        raise SocialError(f"{rules.PLATFORMS[p.platform].name} posts are published by hand: use 'Mark as published'.")
    _needs_video(db, p)
    if not p.account_id:
        raise SocialError("Choose the account to publish to.")
    if when is None:
        when = next_slot(db, p)
    when = _aware(when)
    if when <= _now() + timedelta(minutes=1):
        raise SocialError("Pick a time in the future (or use Publish now).")
    s = get_settings(db, p.user_id)
    clash = db.query(SocialPost).filter(
        SocialPost.user_id == p.user_id, SocialPost.id != p.id, SocialPost.account_id == p.account_id,
        SocialPost.status == "scheduled", SocialPost.scheduled_at.is_not(None)).all()
    gap = timedelta(minutes=s.min_gap_minutes)
    for other in clash:
        if abs(_aware(other.scheduled_at) - when) < gap:
            raise SocialError(f"Too close to \"{other.title}\" on the same account (minimum gap "
                              f"{s.min_gap_minutes} min). Pick another time or use the next free slot.")
    p.scheduled_at, p.status = when, "scheduled"
    p.next_retry_at, p.error = None, ""
    db.commit()
    activity(db, p.user_id, "post.scheduled", f"{p.platform}: {p.title} at {when.isoformat()} by {actor}", post_id=p.id)
    return p


def unschedule(db: Session, p: SocialPost) -> SocialPost:
    if p.status != "scheduled":
        raise SocialError("This post is not scheduled.")
    p.status, p.scheduled_at = "approved", None
    db.commit()
    activity(db, p.user_id, "post.unscheduled", f"{p.platform}: {p.title}", post_id=p.id)
    return p


def delete_post(db: Session, p: SocialPost) -> None:
    if p.status in {"publishing", "success", "pending", "verification_required"}:
        raise SocialError("Published posts stay in the history. Delete them on the platform itself if needed.")
    activity(db, p.user_id, "post.deleted", f"{p.platform}: {p.title}", level="warn")
    db.delete(p)
    db.commit()


# ------------------------------------------------------------------ publishing
def _public_media_urls(m: SocialMedia, count: int) -> list[str]:
    base = settings.public_api_url.rstrip("/")
    if not base.startswith("https://") or "localhost" in base or "127.0.0.1" in base:
        raise ConnectorError("This platform downloads images from a public URL: set PUBLIC_API_URL to this API's "
                             "public https address (e.g. https://autopilot-api-one.vercel.app).", "invalid")
    return [f"{base}/api/social/public-media/{m.public_token}/{i}.jpg" for i in range(count)]


async def _send_video(db: Session, a: SocialAccount, p: SocialPost, m: SocialMedia, text: str, link: str) -> dict:
    path = video_file(m)
    if path is None or not path.is_file():
        raise ConnectorError("The video file is no longer on the server: make or upload it again.", "invalid")
    slides, _ = media_paths(m)
    video = {"path": path, "bytes": path.stat().st_size, "width": m.width, "height": m.height,
             "seconds": (loads(m.spec, {}) or {}).get("seconds") or 0,
             "url": _public_media_urls(m, 1)[0].removesuffix("0.jpg") + "video.mp4"
             if p.platform in video_connectors.NEEDS_URL else "",
             "cover": _jpeg(slides[0].read_bytes()) if slides else b""}
    account = {"handle": a.handle, "external_id": a.external_id}
    send = video_connectors.VIDEO[p.platform]
    return await _with_token(db, a, lambda creds: send(creds, account, text, video=video, link=link, title=p.title,
                                                       alt_text=p.alt_text, extra=loads(p.extra, {})))


def _fetcher(db: Session, p: SocialPost):
    if p.platform == "facebook" and _video_of(db, p):  # a Page video has other fields than a Page post
        return video_connectors.facebook_video_fetch
    return connectors.CONNECTORS[p.platform]["fetch"]


async def _send(db: Session, a: SocialAccount, p: SocialPost, text: str, link: str) -> dict:
    if p.platform == "sandbox":
        m = db.get(SocialMedia, p.media_id) if p.media_id else None
        row = SocialSandboxPost(user_id=p.user_id, account_id=a.id, text=text,
                                media_count=len(media_paths(m)[0]) if m else 0)
        db.add(row)
        db.commit()
        return {"post_id": f"sandbox-{row.id}", "url": ""}
    conn = connectors.CONNECTORS[p.platform]
    if clip := _video_of(db, p):
        return await _send_video(db, a, p, clip, text, link)
    m = db.get(SocialMedia, p.media_id) if p.media_id else None
    slides, pdf = media_paths(m) if m else ([], None)
    kwargs: dict[str, Any] = {"link": link, "alt_text": p.alt_text, "extra": loads(p.extra, {}), "title": p.title,
                              "images": [], "image_urls": []}
    if slides:
        if conn["media"] == "url":
            kwargs["image_urls"] = _public_media_urls(m, len(slides))
        elif conn["media"] == "jpeg":
            kwargs["images"] = [(_jpeg(f.read_bytes()), "image/jpeg") for f in slides[:4]]
            kwargs["sizes"] = [(m.width, m.height)] * min(4, len(slides))
        elif p.platform == "linkedin" and pdf and len(slides) > 1:
            kwargs["pdf"] = pdf.read_bytes()
        else:
            kwargs["images"] = [(f.read_bytes(), "image/png") for f in slides]
    account = {"handle": a.handle, "external_id": a.external_id}
    return await _with_token(db, a, lambda creds: conn["publish"](creds, account, text, **kwargs))


def _verification(p: SocialPost, status: str, method: str, detail: str = "", limitation: str = "") -> None:
    p.verification = dumps({"status": status, "method": method, "detail": detail, "limitation": limitation,
                            "checked_at": _now().isoformat()})


async def publish(db: Session, p: SocialPost, actor: str = "system", force: bool = False) -> SocialPost:
    """Publish one post through the official API, then verify it. Safe to call twice (idempotent)."""
    plat = rules.PLATFORMS[p.platform]
    if p.platform_post_id:  # already on the platform: never post again, verify instead
        return await verify(db, p)
    if not plat.publish:
        raise SocialError(f"{plat.name}: {plat.note}")
    _needs_video(db, p)
    if publishing_paused(db, p.user_id):
        raise SocialError("All publishing is stopped. Resume publishing first (Creator Studio > Publishing or "
                          "say \"resume publishing\").")
    allowed = {"approved", "scheduled", "failed"} | ({"verification_required"} if force else set())
    if p.status not in allowed:
        raise SocialError("Approve the post before publishing it." if p.status in {"draft", "pending_approval"}
                          else f"A post that is {p.status.replace('_', ' ')} cannot be published.")
    a = db.get(SocialAccount, p.account_id) if p.account_id else None
    if a is None or a.user_id != p.user_id:
        raise SocialError("Choose the account to publish to.")
    if a.status in {"disconnected", "expired"}:
        raise SocialError(f"The {plat.name} account {a.handle} is {a.status}: reconnect it first.")
    checks = run_checks(db, p)
    flags = loads(p.risk_flags, [])
    if flags and (not p.approved_by or p.approved_by.startswith("auto")):
        p.status = "pending_approval"
        db.commit()
        raise SocialError("This post has risk flags and needs a person's approval first.")
    if not checks["ok"]:
        p.status, p.error = "failed", "Checks failed: " + " ".join(checks["errors"])
        p.next_retry_at = None
        db.commit()
        activity(db, p.user_id, "publish.blocked", f"{p.platform}: {p.error}", post_id=p.id, level="error")
        return p
    # claim the post atomically so a second worker (or a double click) cannot publish it as well
    claimed = db.query(SocialPost).filter(SocialPost.id == p.id, SocialPost.status == p.status,
                                          SocialPost.platform_post_id == "").update(
        {SocialPost.status: "publishing", SocialPost.attempts: SocialPost.attempts + 1,
         SocialPost.updated_at: now_utc()}, synchronize_session=False)
    db.commit()
    db.refresh(p)
    if not claimed:
        return p
    activity(db, p.user_id, "publish.started", f"{plat.name} {a.handle}: attempt {p.attempts} by {actor}",
             post_id=p.id, account_id=a.id)
    try:
        result = await _send(db, a, p, checks["text"], checks.get("link_with_tracking") or p.link)
    except ConnectorError as exc:
        return _publish_failed(db, p, a, exc)
    except SocialError as exc:
        return _publish_failed(db, p, a, ConnectorError(str(exc), "invalid"))
    p.platform_post_id = str(result["post_id"])[:200]
    p.post_url = result.get("url") or ""
    p.published_at, p.status, p.error, p.next_retry_at = _now(), "pending", "", None
    _verification(p, "pending", "platform response", f"{plat.name} returned post ID {p.platform_post_id}")
    db.commit()
    activity(db, p.user_id, "publish.accepted", f"{plat.name} accepted the post (ID {p.platform_post_id}); verifying",
             post_id=p.id, account_id=a.id)
    if result.get("echo") is not None:  # no read-back API: the platform's own reply is the proof
        return _verify_echo(db, p, result["echo"], checks["text"])
    return await verify(db, p)


_background: set[asyncio.Task] = set()


async def publish_soon(db: Session, p: SocialPost, actor: str, force: bool = False, wait: float = 8.0) -> SocialPost:
    """Publish without holding the request open: uploading and processing a video can take minutes. Quick outcomes
    (refusals, small videos) are still returned directly; later ones arrive as live updates."""
    post_id = p.id

    async def run() -> None:
        with SessionLocal() as s:
            await publish(s, s.get(SocialPost, post_id), actor=actor, force=force)

    task = asyncio.create_task(run())
    _background.add(task)
    task.add_done_callback(_background.discard)
    await asyncio.wait({task}, timeout=wait)
    if task.done():
        task.result()
    else:
        task.add_done_callback(lambda t: t.cancelled() or not t.exception() or log.error(
            "Background publish of %s failed", post_id, exc_info=t.exception()))
    db.refresh(p)
    return p


def _verify_echo(db: Session, p: SocialPost, echo: dict, expected: str) -> SocialPost:
    name = rules.PLATFORMS[p.platform].name
    problems = []
    if not rules.text_matches(expected, echo.get("text", "")):
        problems.append("the stored text differs from what was sent")
    if p.media_id and not echo.get("media_count"):
        problems.append("the video is missing" if _video_of(db, p) else "the image is missing")
    if problems:
        p.status = "verification_required"
        _verification(p, "verification_required", "platform response", "Sent, but " + " and ".join(problems) + ".",
                      rules.PLATFORMS[p.platform].verify)
        db.commit()
        activity(db, p.user_id, "verify.mismatch", f"{name}: " + "; ".join(problems), post_id=p.id, level="warn")
        return p
    p.status = "success"
    _verification(p, "success", "platform response", f"{name} returned the stored message with matching text"
                  + (" and media" if p.media_id else "") + ".", rules.PLATFORMS[p.platform].verify)
    db.commit()
    activity(db, p.user_id, "verify.success", f"{name}: verified {p.post_url or p.platform_post_id}", post_id=p.id)
    return p


def _publish_failed(db: Session, p: SocialPost, a: SocialAccount, exc: ConnectorError) -> SocialPost:
    name = rules.PLATFORMS[p.platform].name
    p.error = str(exc)[:1000]
    if exc.kind == "ambiguous":
        p.status, p.next_retry_at = "verification_required", None
        _verification(p, "verification_required", "unknown outcome", str(exc),
                      "The platform may have published this post. Check the account, then confirm it or retry.")
        level, title = "error", f"Check {name}: outcome of a post is unknown"
    elif exc.kind in {"rate_limit", "transient"} and p.attempts < settings.social_max_retries:
        delay = exc.retry_after or 60 * (2 ** p.attempts)
        p.status, p.next_retry_at = "failed", _now() + timedelta(seconds=min(delay, 6 * 3600))
        level, title = "warn", ""
    else:
        p.status, p.next_retry_at = "failed", None
        level, title = "error", f"{name} post failed: {p.title}"[:200]
    db.commit()
    retry = f"; automatic retry at {p.next_retry_at.isoformat()}" if p.next_retry_at else ""
    activity(db, p.user_id, f"publish.{exc.kind}", f"{name}: {exc}{retry}", post_id=p.id, account_id=a.id, level=level)
    if title:
        notify(db, p.user_id, "social.failed", title, str(exc), link="social-posts")
    return p


async def verify(db: Session, p: SocialPost) -> SocialPost:
    """Read the post back through the platform API and compare it with what was sent."""
    if not p.platform_post_id:
        raise SocialError("This post has no platform post ID yet.")
    name = rules.PLATFORMS[p.platform].name
    expected = loads(p.checks, {}).get("text") or p.caption
    p.verify_attempts += 1
    if p.platform == "youtube" and not p.attempts:  # uploaded by hand: only the public page can be checked
        return await _verify_public_url(db, p)
    if p.platform == "telegram":  # verified from Telegram's reply when sent; it cannot be read back later
        if p.status != "success":
            p.status, p.next_retry_at = "verification_required", None
            _verification(p, "verification_required", "manual", "Check the channel, then confirm the post.",
                          rules.PLATFORMS["telegram"].verify)
        db.commit()
        return p
    a = db.get(SocialAccount, p.account_id) if p.account_id else None
    try:
        if p.platform == "sandbox":
            row = db.get(SocialSandboxPost, p.platform_post_id.removeprefix("sandbox-"))
            fetched = {"found": row is not None, "text": row.text if row else "", "url": "",
                       "media_count": row.media_count if row else 0, "metrics": {"likes": row.likes} if row else {}}
        else:
            if a is None:
                raise ConnectorError("The account was removed, so the post cannot be read back.", "permission")
            fetch = _fetcher(db, p)
            account = {"handle": a.handle, "external_id": a.external_id}
            fetched = await _with_token(db, a, lambda creds: fetch(creds, account, p.platform_post_id))
    except ConnectorError as exc:
        if exc.kind in {"transient", "rate_limit"} and p.verify_attempts < 5:
            p.status, p.next_retry_at = "pending", _now() + timedelta(seconds=exc.retry_after or 120)
            _verification(p, "pending", "api read-back", f"Could not read the post yet: {exc}")
        else:
            p.status, p.next_retry_at = "verification_required", None
            limitation = rules.PLATFORMS[p.platform].verify if exc.kind == "permission" else ""
            _verification(p, "verification_required", "api read-back", str(exc), limitation)
            notify(db, p.user_id, "social.verify", f"Confirm your {name} post: {p.title}"[:200],
                   "It was accepted by the platform but could not be read back automatically.", link="social-posts")
        db.commit()
        activity(db, p.user_id, "verify.unavailable", f"{name}: {exc}", post_id=p.id, level="warn")
        return p
    if not fetched.get("found"):
        if p.verify_attempts < 3:
            p.status, p.next_retry_at = "pending", _now() + timedelta(minutes=2 * p.verify_attempts)
            _verification(p, "pending", "api read-back", "Not visible yet; checking again shortly.")
        else:
            p.status, p.next_retry_at = "verification_required", None
            _verification(p, "verification_required", "api read-back",
                          f"{name} confirmed the post ID but the post could not be found when read back.")
            notify(db, p.user_id, "social.verify", f"Check your {name} post: {p.title}"[:200],
                   "The post could not be found after publishing.", link="social-posts")
        db.commit()
        activity(db, p.user_id, "verify.not_found", f"{name}: attempt {p.verify_attempts}", post_id=p.id, level="warn")
        return p
    if fetched.get("url"):
        p.post_url = fetched["url"]
    problems = list(fetched.get("problems") or [])
    wanted = loads(p.extra, {}).get("privacy") or "public"
    if fetched.get("privacy") and fetched["privacy"] != wanted:
        problems.append(f"{name} set the video to {fetched['privacy']} instead of {wanted} (it does this for API "
                        "projects Google has not audited; change it in YouTube Studio)")
    if not rules.text_matches(expected, fetched.get("text", "")):
        problems.append("the text on the platform differs from what was sent")
    if p.media_id and fetched.get("media_count") == 0 and p.platform in {"x", "bluesky", "sandbox"}:
        problems.append("the image or video is missing")
    if fetched.get("metrics"):
        _store_metrics(db, p, fetched["metrics"])
    if problems:
        p.status, p.next_retry_at = "verification_required", None
        _verification(p, "verification_required", "api read-back", "Found, but " + " and ".join(problems) + ".")
        db.commit()
        activity(db, p.user_id, "verify.mismatch", f"{name}: " + "; ".join(problems), post_id=p.id, level="warn")
        return p
    p.status, p.next_retry_at = "success", None
    _verification(p, "success", "api read-back", f"Read back from {name}: post found with matching text"
                  + (" and media" if p.media_id else "") + ".")
    db.commit()
    activity(db, p.user_id, "verify.success", f"{name}: verified {p.post_url or p.platform_post_id}", post_id=p.id)
    return p


async def _verify_public_url(db: Session, p: SocialPost) -> SocialPost:
    """YouTube (published by hand): the public oEmbed endpoint confirms the video exists and is public."""
    try:
        async with httpx.AsyncClient(timeout=15, transport=connectors.transport) as client:
            resp = await client.get("https://www.youtube.com/oembed", params={"url": p.post_url, "format": "json"})
    except httpx.HTTPError as exc:
        p.status = "verification_required"
        _verification(p, "verification_required", "public oEmbed lookup", f"Lookup failed: {type(exc).__name__}")
        db.commit()
        return p
    if resp.status_code == 200:
        title = resp.json().get("title", "")
        p.status = "success"
        _verification(p, "success", "public oEmbed lookup", f"YouTube reports a public video titled \"{title}\".")
    else:
        p.status = "verification_required"
        _verification(p, "verification_required", "public oEmbed lookup",
                      f"YouTube did not find a public video at this URL (HTTP {resp.status_code}). It may be private, "
                      "unlisted or still processing.")
    db.commit()
    activity(db, p.user_id, f"verify.{p.status}", f"YouTube {p.post_url}", post_id=p.id,
             level="info" if p.status == "success" else "warn")
    return p


async def mark_published(db: Session, p: SocialPost, url: str, actor: str) -> SocialPost:
    """For platforms published by hand (YouTube): record the URL, then verify it independently."""
    if p.platform != "youtube":
        raise SocialError("Use Publish for this platform; manual marking is for YouTube.")
    if p.status not in {"approved", "scheduled", "verification_required"}:
        raise SocialError("Approve the post first.")
    m = re.search(r"(?:v=|youtu\.be/|shorts/)([\w-]{6,})", url or "")
    if not m:
        raise SocialError("Paste the YouTube video URL (youtube.com/watch?v=…, youtu.be/… or /shorts/…).")
    p.platform_post_id, p.post_url, p.published_at = m.group(1), url.strip(), _now()
    p.status, p.attempts = "pending", 0
    db.commit()
    activity(db, p.user_id, "publish.manual", f"YouTube video recorded by {actor}: {url}", post_id=p.id)
    p.verify_attempts = 0
    return await verify(db, p)


def confirm(db: Session, p: SocialPost, actor: str, url: str = "") -> SocialPost:
    """A person confirms a post they can see on the platform. Recorded as a manual confirmation."""
    if p.status != "verification_required":
        raise SocialError("Only posts that need verification can be confirmed.")
    if url:
        if not re.match(r"https://", url):
            raise SocialError("Paste the post's https URL.")
        p.post_url = url.strip()[:500]
    if not p.post_url:
        raise SocialError("Paste the post's URL so the confirmation can be checked later.")
    if not p.platform_post_id:
        p.platform_post_id = f"manual:{p.post_url[-120:]}"
        p.published_at = p.published_at or _now()
    p.status, p.error = "success", ""
    _verification(p, "success", "manual confirmation", f"Confirmed by {actor}, who saw the post at {p.post_url}.")
    db.commit()
    activity(db, p.user_id, "verify.confirmed", f"{p.platform}: confirmed by {actor}", post_id=p.id)
    return p


# ------------------------------------------------------------------ metrics
ENGAGEMENT_KEYS = ("likes", "comments", "shares", "reposts", "saves", "quotes")
REACH_KEYS = ("impressions", "views", "reach")


def _store_metrics(db: Session, p: SocialPost, values: dict) -> None:
    clean = {k: int(v) for k, v in values.items() if isinstance(v, (int, float)) and v is not None}
    if not clean:
        return
    p.metrics, p.metrics_at = dumps(clean), _now()
    db.add(SocialMetric(user_id=p.user_id, post_id=p.id, values=dumps(clean)))


async def refresh_metrics(db: Session, p: SocialPost) -> SocialPost:
    if p.status != "success" or not p.platform_post_id or p.platform == "telegram" \
            or (p.platform == "youtube" and not p.attempts) or p.platform_post_id.startswith("manual:"):
        return p
    a = db.get(SocialAccount, p.account_id) if p.account_id else None
    try:
        if p.platform == "sandbox":
            row = db.get(SocialSandboxPost, p.platform_post_id.removeprefix("sandbox-"))
            fetched = {"found": row is not None, "metrics": {"likes": row.likes} if row else {}}
        elif a is None or a.status != "connected":
            return p
        else:
            fetch = _fetcher(db, p)
            account = {"handle": a.handle, "external_id": a.external_id}
            fetched = await _with_token(db, a, lambda creds: fetch(creds, account, p.platform_post_id))
    except ConnectorError as exc:
        activity(db, p.user_id, "metrics.failed", f"{p.platform}: {exc}", post_id=p.id, level="warn")
        return p
    if not fetched.get("found"):
        p.status = "verification_required"
        _verification(p, "verification_required", "metrics read-back", "The post is no longer visible on the "
                      "platform (deleted or hidden?).")
        db.commit()
        activity(db, p.user_id, "post.missing", f"{p.platform}: post no longer found", post_id=p.id, level="warn")
        return p
    _store_metrics(db, p, fetched.get("metrics") or {})
    p.metrics_at = _now()
    db.commit()
    return p


def engagement(metrics: dict) -> int:
    return sum(int(metrics.get(k) or 0) for k in ENGAGEMENT_KEYS)


def reach(metrics: dict) -> int | None:
    for k in REACH_KEYS:
        if metrics.get(k):
            return int(metrics[k])
    return None


# ===================================================================== overview, calendar, analytics
def overview(db: Session, user_id: str) -> dict:
    posts = db.query(SocialPost).filter(SocialPost.user_id == user_id).all()
    by_status: dict[str, int] = {}
    for p in posts:
        by_status[p.status] = by_status.get(p.status, 0) + 1
    accounts = db.query(SocialAccount).filter(SocialAccount.user_id == user_id,
                                              SocialAccount.status != "disconnected").all()
    s = get_settings(db, user_id)
    now = _now()
    week_start = (now - timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    freq = loads(s.frequency, {})
    progress = []
    for pid, target in freq.items():
        if not target:
            continue
        done = sum(1 for p in posts if p.platform == pid and p.published_at and _aware(p.published_at) >= week_start
                   and p.status in LIVE)
        planned = sum(1 for p in posts if p.platform == pid and p.status == "scheduled" and p.scheduled_at
                      and week_start <= _aware(p.scheduled_at) < week_start + timedelta(days=7))
        progress.append({"platform": pid, "name": rules.PLATFORMS[pid].name, "target": target, "published": done,
                         "scheduled": planned})
    upcoming = sorted((p for p in posts if p.status == "scheduled" and p.scheduled_at),
                      key=lambda p: _aware(p.scheduled_at))[:6]
    waiting = sorted((p for p in posts if p.status == "pending_approval"), key=lambda p: _aware(p.created_at),
                     reverse=True)[:6]
    recent = db.query(SocialActivity).filter(SocialActivity.user_id == user_id).order_by(
        SocialActivity.created_at.desc()).limit(12).all()
    leads = db.query(SocialLead).filter(SocialLead.user_id == user_id).all()
    return {"by_status": by_status, "total": len(posts),
            "accounts": [account_dict(a) for a in accounts],
            "accounts_attention": sum(1 for a in accounts if a.status in {"expired", "error"}),
            "mode": s.mode, "autopilot_enabled": s.autopilot_enabled, "video_plan": video_plan(s),
            "publishing_paused": s.publishing_paused, "waiting": posts_payload(db, waiting),
            "week_progress": progress, "upcoming": posts_payload(db, upcoming),
            "activity": [activity_dict(x) for x in recent],
            "leads": {"total": len(leads), "new": sum(1 for x in leads if x.status == "new")},
            "llm_available": _llm().available}


HUB_ORDER = ("instagram", "facebook", "youtube", "telegram", "linkedin", "x", "threads", "pinterest", "bluesky",
             "sandbox")


def hub(db: Session, user_id: str) -> dict:
    """Everything the ALTRON social room shows, in one call: channels with their true state, what waits for the
    owner's OK, what is coming up, the automation switches and what measured numbers say works best."""
    accounts = db.query(SocialAccount).filter(SocialAccount.user_id == user_id,
                                              SocialAccount.status != "disconnected").all()
    channels = []
    for pid in HUB_ORDER:
        plat = rules.PLATFORMS[pid]
        mine = [a for a in accounts if a.platform == pid]
        state = ("connected" if any(a.status == "connected" for a in mine) else "attention" if mine
                 else "manual" if pid == "youtube" else "not_connected")
        channels.append({"id": pid, "name": plat.name, "state": state, "kind": "post",
                         "accounts": [account_dict(a) for a in mine], "can_publish": plat.publish,
                         "connect": list(plat.connect), "docs": plat.docs, "note": plat.note, "metrics": plat.metrics})
    from ..crm import whatsapp

    channels.insert(6, {"id": "whatsapp", "name": "WhatsApp Business", "kind": "messages", "accounts": [],
                        "state": "connected" if whatsapp.configured() else "not_connected", "can_publish": False,
                        "connect": [], "docs": "https://developers.facebook.com/docs/whatsapp/cloud-api/get-started",
                        "note": "WhatsApp has no official API for posting a Status or Channel update. ALTRON answers "
                                "customers who message you first, in the UltraCRM inbox, and never sends bulk "
                                "messages to people who did not opt in.", "metrics": ""})
    s = get_settings(db, user_id)
    waiting = db.query(SocialPost).filter(SocialPost.user_id == user_id, SocialPost.status == "pending_approval") \
        .order_by(SocialPost.created_at.desc()).limit(12).all()
    upcoming = db.query(SocialPost).filter(SocialPost.user_id == user_id, SocialPost.status == "scheduled") \
        .order_by(SocialPost.scheduled_at).limit(6).all()
    problems = db.query(SocialPost).filter(SocialPost.user_id == user_id,
                                           SocialPost.status.in_(("failed", "verification_required"))).count()
    stats = analytics(db, user_id, 30)
    return {"channels": channels,
            "settings": {k: v for k, v in settings_dict(s).items() if k in {
                "mode", "autopilot_enabled", "autopilot_time", "autopilot_ideas", "publishing_paused",
                "last_autopilot_at", "video_plan"}},
            "waiting": posts_payload(db, waiting), "upcoming": posts_payload(db, upcoming), "problems": problems,
            "results": {"published": stats["published"], "engagement": stats["engagement"], "reach": stats["reach"],
                        "insights": stats["insights"], "best_times": stats["best_times"][:3],
                        "top_posts": stats["top_posts"][:3]},
            "llm_available": _llm().available}


def activity_dict(x: SocialActivity) -> dict:
    return {"id": x.id, "event": x.event, "detail": x.detail, "level": x.level, "post_id": x.post_id,
            "account_id": x.account_id, "created_at": iso(x.created_at)}


def calendar(db: Session, user_id: str, start: datetime, end: datetime) -> list[dict]:
    posts = db.query(SocialPost).filter(
        SocialPost.user_id == user_id,
        or_(SocialPost.scheduled_at.between(start, end), SocialPost.published_at.between(start, end))).all()
    return posts_payload(db, sorted(posts, key=lambda p: _aware(p.published_at or p.scheduled_at)))


def analytics(db: Session, user_id: str, days: int = 30) -> dict:
    """Numbers exactly as the platforms reported them; nothing estimated. Sparse data is said so."""
    since = _now() - timedelta(days=days)
    s = get_settings(db, user_id)
    posts = db.query(SocialPost).filter(SocialPost.user_id == user_id, SocialPost.published_at.is_not(None),
                                        SocialPost.published_at >= since, SocialPost.status.in_(LIVE),
                                        SocialPost.platform != "sandbox").all()  # test posts never count
    with_metrics = [p for p in posts if loads(p.metrics, {})]
    totals: dict[str, int] = {}
    for p in with_metrics:
        for k, v in loads(p.metrics, {}).items():
            totals[k] = totals.get(k, 0) + int(v or 0)
    total_eng = sum(totals.get(k, 0) for k in ENGAGEMENT_KEYS)
    total_reach = next((totals[k] for k in REACH_KEYS if totals.get(k)), None)

    def group(key) -> list[dict]:
        buckets: dict[str, list[SocialPost]] = {}
        for p in posts:
            buckets.setdefault(key(p), []).append(p)
        out = []
        for k, items in buckets.items():
            measured = [loads(x.metrics, {}) for x in items if loads(x.metrics, {})]
            eng = [engagement(m) for m in measured]
            out.append({"key": k, "posts": len(items), "measured": len(measured),
                        "engagement": sum(eng), "avg_engagement": round(sum(eng) / len(eng), 1) if eng else None})
        return sorted(out, key=lambda r: -(r["avg_engagement"] or -1))

    by_platform = group(lambda p: p.platform)
    by_category = group(lambda p: p.category)
    ranked = sorted(with_metrics, key=lambda p: engagement(loads(p.metrics, {})), reverse=True)
    slots: dict[str, list[int]] = {}
    for p in with_metrics:
        local = _local(p.published_at, s.utc_offset_minutes)
        slots.setdefault(f"{local.strftime('%a')} {local.hour:02d}:00", []).append(engagement(loads(p.metrics, {})))
    best_times = sorted(({"slot": k, "posts": len(v), "avg_engagement": round(sum(v) / len(v), 1)}
                         for k, v in slots.items() if len(v) >= 2), key=lambda r: -r["avg_engagement"])[:5]
    weeks = []
    for i in range(7, -1, -1):
        ws = (_now() - timedelta(days=_now().weekday(), weeks=i)).replace(hour=0, minute=0, second=0, microsecond=0)
        we = ws + timedelta(days=7)
        items = db.query(SocialPost).filter(SocialPost.user_id == user_id, SocialPost.published_at >= ws,
                                            SocialPost.published_at < we, SocialPost.status.in_(LIVE),
                                            SocialPost.platform != "sandbox").all()
        weeks.append({"week": ws.date().isoformat(), "posts": len(items),
                      "engagement": sum(engagement(loads(x.metrics, {})) for x in items)})
    leads = db.query(SocialLead).filter(SocialLead.user_id == user_id, SocialLead.created_at >= since).all()
    leads_by_platform: dict[str, int] = {}
    for lead in leads:
        leads_by_platform[lead.platform or "unknown"] = leads_by_platform.get(lead.platform or "unknown", 0) + 1
    failed = db.query(SocialPost).filter(SocialPost.user_id == user_id, SocialPost.status == "failed",
                                         SocialPost.updated_at >= since).count()
    return {"days": days, "published": len(posts), "measured": len(with_metrics), "totals": totals,
            "engagement": total_eng, "reach": total_reach,
            "engagement_rate": round(total_eng / total_reach * 100, 2) if total_reach else None,
            "by_platform": by_platform, "by_category": by_category,
            "top_posts": posts_payload(db, ranked[:5]),
            "weak_posts": posts_payload(db, [p for p in ranked[::-1][:3] if len(ranked) >= 6]),
            "best_times": best_times, "best_times_note": "" if best_times else
            "Not enough measured posts yet: best times need at least two posts in the same weekday and hour.",
            "weeks": weeks, "leads": len(leads), "leads_by_platform": leads_by_platform, "failed": failed,
            "insights": _insights(by_platform, by_category, best_times, failed, len(with_metrics), len(posts))}


def _insights(by_platform, by_category, best_times, failed, measured, published) -> list[str]:
    out = []
    if published and measured < published:
        out.append(f"{published - measured} of {published} published posts have no metrics yet (the platform does "
                   "not report them, or they are still being collected).")
    cats = [c for c in by_category if c["avg_engagement"] is not None and c["measured"] >= 2]
    if len(cats) >= 2:
        out.append(f"{cats[0]['key'].title()} posts averaged {cats[0]['avg_engagement']} engagements, "
                   f"versus {cats[-1]['avg_engagement']} for {cats[-1]['key']} posts.")
    plats = [p for p in by_platform if p["avg_engagement"] is not None and p["measured"] >= 2]
    if len(plats) >= 2:
        out.append(f"{rules.PLATFORMS[plats[0]['key']].name} is your strongest platform so far "
                   f"({plats[0]['avg_engagement']} average engagements per post).")
    if best_times:
        out.append(f"Best measured time slot: {best_times[0]['slot']} ({best_times[0]['avg_engagement']} average "
                   f"engagements over {best_times[0]['posts']} posts).")
    if failed:
        out.append(f"{failed} post(s) failed in this period: open Posts → Failed to see why.")
    return out


def report(db: Session, user_id: str, period: str = "week") -> dict:
    days = 7 if period == "week" else 30
    cur = analytics(db, user_id, days)
    since_prev, until_prev = _now() - timedelta(days=days * 2), _now() - timedelta(days=days)
    prev_posts = db.query(SocialPost).filter(SocialPost.user_id == user_id, SocialPost.published_at >= since_prev,
                                             SocialPost.published_at < until_prev, SocialPost.status.in_(LIVE),
                                             SocialPost.platform != "sandbox").all()
    prev_eng = sum(engagement(loads(p.metrics, {})) for p in prev_posts)
    return {"period": period, "days": days, "current": cur,
            "previous": {"published": len(prev_posts), "engagement": prev_eng},
            "change": {"published": cur["published"] - len(prev_posts), "engagement": cur["engagement"] - prev_eng},
            "generated_at": _now().isoformat()}


# ===================================================================== leads
SENSITIVE = re.compile(r"\b(price|pricing|cost|quote|budget|refund|complain|complaint|angry|legal|lawyer|contract|"
                       r"invoice|payment|deadline|urgent|scam|fraud|lawsuit)\b", re.I)


def lead_dict(x: SocialLead) -> dict:
    return {"id": x.id, "name": x.name, "contact": x.contact, "company": x.company, "platform": x.platform,
            "source_post_id": x.source_post_id, "message": x.message, "status": x.status, "sensitive": x.sensitive,
            "notes": x.notes, "reply_draft": x.reply_draft, "created_at": iso(x.created_at),
            "updated_at": iso(x.updated_at)}


def save_lead(db: Session, user_id: str, data: dict, lead: SocialLead | None = None) -> SocialLead:
    if data.get("source_post_id"):
        p = db.get(SocialPost, data["source_post_id"])
        if p is None or p.user_id != user_id:
            raise SocialError("Source post not found.")
    new = lead is None
    lead = lead or SocialLead(user_id=user_id)
    for k in ("name", "contact", "company", "platform", "message", "notes", "reply_draft"):
        if data.get(k) is not None:
            setattr(lead, k, str(data[k]).strip())
    if "source_post_id" in data:
        lead.source_post_id = data["source_post_id"] or None
    if data.get("status") is not None:
        if data["status"] not in {"new", "contacted", "qualified", "won", "lost", "archived"}:
            raise SocialError("Unknown lead status.")
        lead.status = data["status"]
    lead.sensitive = bool(data.get("sensitive")) or bool(SENSITIVE.search(lead.message or ""))
    lead.updated_at = now_utc()
    if new:
        db.add(lead)
    db.commit()
    activity(db, user_id, "lead.saved" if not new else "lead.created", f"{lead.name or lead.contact}: {lead.status}"
             + (" (needs a human: sensitive)" if lead.sensitive else ""))
    return lead


def _llm():
    from ..llm import get_provider

    return get_provider()


async def draft_reply(db: Session, lead: SocialLead) -> SocialLead:
    """Draft a reply for a person to review and send. It never promises prices, dates or commitments."""
    brand = brand_dict(get_brand(db, lead.user_id))
    who = brand.get("person_name") or brand.get("company") or "our team"
    provider = _llm()
    sensitive = bool(SENSITIVE.search(lead.message or ""))
    if provider.available:
        prompt = (
            f"You write replies for {who} ({brand.get('company', '')}). Voice: {brand.get('voice', '')}.\n"
            f"Services actually offered: {', '.join(brand.get('services', []))}.\n"
            "Rules: thank them, answer only what you can from the services list, ask one clarifying question, and "
            "suggest a short call or email to discuss details. NEVER state prices, discounts, delivery dates, "
            "guarantees or commitments. Do not invent facts. 60-120 words. Plain text, no hashtags.")
        try:
            result = await provider.complete([{"role": "system", "content": prompt},
                                              {"role": "user", "content": f"Message from {lead.name or 'a visitor'} "
                                               f"on {lead.platform or 'social media'}:\n{lead.message}"}])
            text = (result.content or "").strip()
        except Exception as exc:  # noqa: BLE001
            raise SocialError(f"The language model failed: {exc}") from exc
        flags = [f for f in rules.risk_flags(text) if f["code"] in {"pricing", "commitment"}]
        if flags:
            text += "\n\n[Check before sending: the draft mentions " + ", ".join(f["match"] for f in flags) + "]"
    else:
        first = (lead.name or "").split(" ")[0] or "there"
        text = (f"Hi {first}, thank you for reaching out! I'd be glad to understand what you're working on. "
                f"Could you share a little more about the problem you want to solve and your timeline? "
                f"Happy to continue by email or a short call. — {who}")
    lead.reply_draft, lead.sensitive = text, lead.sensitive or sensitive
    lead.updated_at = now_utc()
    db.commit()
    activity(db, lead.user_id, "lead.reply_drafted", f"{lead.name or lead.contact}"
             + (" — sensitive: review before replying" if lead.sensitive else ""))
    return lead


# ===================================================================== worker
async def run_due_once() -> dict:
    """Publish due posts, retry safe failures, re-verify pending posts, refresh metrics, run autopilot."""
    stats = {"published": 0, "retried": 0, "verified": 0, "metrics": 0, "autopilot": 0, "videos": 0}
    now = _now()
    with SessionLocal() as db:
        # paused workspaces keep their scheduled posts and retries untouched until publishing resumes
        held = [s.user_id for s in db.query(SocialSettings).filter(SocialSettings.publishing_paused.is_(True)).all()]
        due = db.query(SocialPost).filter(SocialPost.status == "scheduled", SocialPost.scheduled_at <= now,
                                          SocialPost.user_id.not_in(held)).limit(20).all()
        for p in due:
            try:
                await publish(db, p, actor="scheduler")
                stats["published"] += 1
            except SocialError as exc:
                p.status, p.error = "failed", str(exc)
                db.commit()
                activity(db, p.user_id, "publish.blocked", f"{p.platform}: {exc}", post_id=p.id, level="error")
                notify(db, p.user_id, "social.failed", f"Scheduled post not published: {p.title}"[:200], str(exc),
                       link="social-posts")
        retry = db.query(SocialPost).filter(SocialPost.status == "failed", SocialPost.next_retry_at.is_not(None),
                                            SocialPost.next_retry_at <= now, SocialPost.user_id.not_in(held),
                                            SocialPost.attempts < settings.social_max_retries).limit(20).all()
        for p in retry:
            p.next_retry_at = None
            db.commit()
            try:
                await publish(db, p, actor="automatic retry")
                stats["retried"] += 1
            except SocialError as exc:
                activity(db, p.user_id, "retry.skipped", str(exc), post_id=p.id, level="warn")
        pending = db.query(SocialPost).filter(SocialPost.status == "pending", SocialPost.platform_post_id != "",
                                              or_(SocialPost.next_retry_at.is_(None),
                                                  SocialPost.next_retry_at <= now)).limit(20).all()
        for p in pending:
            await verify(db, p)
            stats["verified"] += 1
        stale = now - timedelta(hours=6)
        fresh = db.query(SocialPost).filter(SocialPost.status == "success", SocialPost.published_at >= now - timedelta(days=30),
                                            or_(SocialPost.metrics_at.is_(None), SocialPost.metrics_at <= stale)).limit(25).all()
        for p in fresh:
            await refresh_metrics(db, p)
            stats["metrics"] += 1
        # a restart in the middle of an upload leaves a post "publishing": its outcome is unknown, so a person decides
        for p in db.query(SocialPost).filter(SocialPost.status == "publishing",
                                             SocialPost.updated_at <= now - timedelta(minutes=45)).limit(20).all():
            a = db.get(SocialAccount, p.account_id) if p.account_id else None
            if a is not None:
                _publish_failed(db, p, a, ConnectorError("Publishing was interrupted before the platform answered.",
                                                         "ambiguous"))
        for s in db.query(SocialSettings).filter(SocialSettings.video_plan.like('%"enabled"%true%')).all():
            plan = video_plan(s)
            if plan["enabled"] and _due(s, plan["time"], s.last_video_at, now):
                from .video import run_daily

                s.last_video_at = now  # one attempt a day
                db.commit()
                try:
                    run_daily(db, s.user_id, actor="daily video")
                    stats["videos"] += 1
                except SocialError as exc:
                    activity(db, s.user_id, "video.failed", str(exc), level="error")
                    notify(db, s.user_id, "social.failed", "Today's video was not made", str(exc), link="social-video")
        for s in db.query(SocialSettings).filter(SocialSettings.autopilot_enabled.is_(True)).all():
            if _due(s, s.autopilot_time, s.last_autopilot_at, now):
                from .content import autopilot_run  # local import: content imports this module

                s.last_autopilot_at = now
                db.commit()
                try:
                    await autopilot_run(db, s.user_id, actor="daily autopilot")
                    stats["autopilot"] += 1
                except SocialError as exc:
                    activity(db, s.user_id, "autopilot.failed", str(exc), level="error")
    return stats


def _due(s: SocialSettings, at: str, last: datetime | None, now: datetime) -> bool:
    local = _local(now, s.utc_offset_minutes)
    hh, mm = (int(x) for x in at.split(":"))
    if (local.hour, local.minute) < (hh, mm):
        return False
    last = _aware(last)
    return last is None or _local(last, s.utc_offset_minutes).date() < local.date()


class Worker:
    def __init__(self, interval: float = 60.0):
        self.interval = interval
        self._task: asyncio.Task | None = None

    async def start(self) -> None:
        self._task = asyncio.create_task(self._loop(), name="social-worker")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)

    async def _loop(self) -> None:
        from ..services import control

        while True:
            error = ""
            try:
                if not control.is_halted():
                    await run_due_once()
            except Exception as exc:  # noqa: BLE001
                error = str(exc)
                log.exception("Social worker error")
            control.beat("social", self.interval, error)
            await asyncio.sleep(self.interval)


worker = Worker()
