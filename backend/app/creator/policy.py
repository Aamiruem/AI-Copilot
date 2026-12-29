"""The content agency layer on top of Creator Studio: guided setup, the publishing policy, sensitive-topic gating,
the content calendar and the command-center map of what is (and is not) connected.

Publishing rules (from the agency brief, enforced here and in social.service.publish):
- The first publication always needs the creator's own approval: a policy never acts before one manual approval.
- A policy acts only after the creator confirmed its limits (platforms, daily cap, minimum QA score).
- Sensitive content (political, medical, financial, legal, sponsored) always needs a fresh, manual approval.
- "Stop all publishing" (SocialSettings.publishing_paused) blocks every send and every automatic approval.
- Nothing is invented: views, subscribers and demographics come only from connected platform APIs.
"""
from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from ..models import CreatorApproval, CreatorPackage, CreatorProfile, SocialAccount, SocialPost, dumps, iso, loads
from . import studio
from .studio import CreatorError

PLATFORMS = {"youtube": "YouTube", "instagram": "Instagram", "facebook": "Facebook", "linkedin": "LinkedIn",
             "x": "X (Twitter)"}
CONTENT_TYPES = {"long": "YouTube long-form", "shorts": "YouTube Shorts", "reels": "Instagram / Facebook Reels",
                 "posts": "LinkedIn and X posts", "tutorials": "Tutorials", "news": "News explainers",
                 "reviews": "Reviews and comparisons", "stories": "Storytelling and documentary"}
VISUAL_STYLES = {"generated": "AI-generated visuals", "footage": "Real footage with AI editing",
                 "both": "Both"}
PUBLISH_MODES = {"approve_each", "policy"}
AUTO_PLATFORMS = ("youtube", "instagram")  # what a creator package approval produces drafts for
POLICY_ACTOR = "policy (auto)"
DEFAULT_POLICY = {"platforms": ["instagram"], "max_per_day": 1, "min_quality": 85, "confirmed_at": "",
                  "confirmed_by": ""}

# Content that always needs a person's fresh approval, whatever the policy says.
SENSITIVE: list[tuple[str, str, re.Pattern]] = [
    ("political", "Political, religious or controversial",
     re.compile(r"\b(election|elections|vote for|voting|bjp|congress party|aap party|modi|rahul gandhi|trump|biden|"
                r"parliament bill|religion|religious|hindu|muslim|christian|caste|war|israel|palestine|gaza|ukraine|"
                r"russia|abortion|protest|riot)\b", re.I)),
    ("medical", "Medical or health advice",
     re.compile(r"\b(medical|medicine|disease|cancer|diabetes|cure[sd]?|treatment|symptoms?|diagnos\w*|vaccines?|"
                r"mental health|therapy|depression|weight loss|supplements?|dosage|doctor)\b", re.I)),
    ("financial", "Money, investing or earnings",
     re.compile(r"\b(invest\w*|stock market|stocks|shares|crypto\w*|bitcoin|trading|mutual funds?|loans?|"
                r"insurance|tax(es)?|income tax|earn money|make money|passive income|get rich|returns guaranteed)\b",
                re.I)),
    ("legal", "Legal matters",
     re.compile(r"\b(lawsuit|legal advice|court|lawyer|attorney|copyright strike|visa|immigration|"
                r"illegal|piracy)\b", re.I)),
    ("sponsored", "Sponsored, affiliate or paid promotion",
     re.compile(r"(\bsponsored\b|\bpaid partnership\b|\baffiliate\b|\bpromo code\b|\bdiscount code\b|#ad\b|"
                r"\bbrand deal\b|\buse my link\b)", re.I)),
]


# ===================================================================== sensitive topics
def _package_text(pkg: CreatorPackage) -> str:
    c = loads(pkg.content, {}) or {}
    parts = [pkg.topic, c.get("title", ""), c.get("hook", ""), c.get("cta", ""), c.get("description", ""),
             " ".join(s.get("heading", "") + " " + s.get("text", "") for s in c.get("sections") or []),
             (c.get("short") or {}).get("script", ""), (c.get("reel") or {}).get("caption", ""),
             " ".join(c.get("tags") or []), " ".join(c.get("hashtags") or [])]
    return "\n".join(p for p in parts if p)


def sensitive(text: str) -> list[dict]:
    """Categories that always need a fresh, manual approval, each with the words that triggered it."""
    out = []
    for code, label, pattern in SENSITIVE:
        m = pattern.search(text or "")
        if m:
            out.append({"code": code, "label": label, "match": m.group(0).strip()[:40]})
    return out


def package_sensitive(pkg: CreatorPackage) -> list[dict]:
    return sensitive(_package_text(pkg))


# ===================================================================== setup (the agency brief)
def setup_dict(p: CreatorProfile | None) -> dict:
    if p is None:
        return {"brand_name": "", "platforms": [], "content_types": [], "visual_style": "both", "cadence": 3,
                "budget": "", "publish_mode": "approve_each", "setup_done": False}
    return {"brand_name": p.brand_name, "platforms": loads(p.platforms, []), "content_types": loads(p.content_types, []),
            "visual_style": p.visual_style, "cadence": p.cadence, "budget": p.budget,
            "publish_mode": p.publish_mode, "setup_done": p.setup_done}


def apply_setup(db: Session, user_id: str, data: dict, actor: str) -> dict:
    """Save every setup answer where the rest of the app reads it: the creator profile (identity, language, voice,
    cadence, publishing mode), the Social brand (name, colors) and Social posting frequency. A policy is never
    switched on here: its limits are confirmed separately in Publishing."""
    from ..social import service as social

    platforms = [x for x in dict.fromkeys(data.get("platforms") or []) if x in PLATFORMS]
    if not platforms:
        raise CreatorError("Choose at least one platform.")
    niche = (data.get("niche") or "").strip()
    if not niche:
        raise CreatorError("Choose your main content niche.")
    mode = data.get("publish_mode") or "approve_each"
    if mode not in PUBLISH_MODES:
        raise CreatorError("Publishing must be approve_each or policy.")
    cadence = max(1, min(int(data.get("cadence") or 3), 14))
    p = studio.update_profile(db, user_id, {
        "niche": niche, "pillars": data.get("pillars"), "audience": data.get("audience"),
        "language": data.get("language"), "voice": data.get("voice"), "tone": data.get("tone"),
        "brand_style": data.get("brand_style"), "instagram_niche": data.get("instagram_niche"),
        "channel_url": data.get("channel_url"),
    })
    p.brand_name = (data.get("brand_name") or "").strip()[:120]
    p.platforms = dumps(platforms)
    p.content_types = dumps([x for x in dict.fromkeys(data.get("content_types") or []) if x in CONTENT_TYPES])
    p.visual_style = data.get("visual_style") if data.get("visual_style") in VISUAL_STYLES else "both"
    p.cadence = cadence
    p.budget = (data.get("budget") or "").strip()[:40]
    if mode != p.publish_mode:
        p.publish_mode = mode
        if mode == "approve_each":  # switching back to manual drops the confirmation
            pol = policy_dict(p)
            p.policy = dumps({**pol, "confirmed_at": "", "confirmed_by": ""})
    p.setup_done = True
    p.updated_at = datetime.now(UTC)
    db.commit()

    brand: dict = {}
    if p.brand_name:
        current = social.brand_dict(social.get_brand(db, user_id))
        if not current.get("company"):
            brand["company"] = p.brand_name
    colors = {k: v for k, v in (data.get("colors") or {}).items()
              if k in {"primary", "secondary", "accent", "background", "text"} and v}
    if colors:
        brand["colors"] = colors
    if brand:
        social.update_brand(db, user_id, brand)
    s = social.get_settings(db, user_id)
    freq = loads(s.frequency, {}) or {}
    for x in platforms:
        freq[x] = cadence
    s.frequency = dumps(freq)
    db.commit()
    social.activity(db, user_id, "creator.setup", f"Creator setup saved by {actor}: {', '.join(platforms)}; "
                                                  f"{cadence}/week; publishing {mode.replace('_', ' ')}.")
    return {"profile": studio.profile_dict(p), "setup": setup_dict(p), "policy": policy_dict(p)}


# ===================================================================== publishing policy
def policy_dict(p: CreatorProfile | None) -> dict:
    pol = {**DEFAULT_POLICY, **(loads(p.policy, {}) if p else {})}
    pol["platforms"] = [x for x in pol.get("platforms") or [] if x in AUTO_PLATFORMS]
    pol["mode"] = p.publish_mode if p else "approve_each"
    pol["active"] = pol["mode"] == "policy" and bool(pol.get("confirmed_at"))
    return pol


def update_policy(db: Session, user_id: str, data: dict, actor: str) -> dict:
    p = studio.get_profile(db, user_id, create=True)
    pol = policy_dict(p)
    mode = data.get("mode", pol["mode"])
    if mode not in PUBLISH_MODES:
        raise CreatorError("Mode must be approve_each or policy.")
    if data.get("platforms") is not None:
        pol["platforms"] = [x for x in dict.fromkeys(data["platforms"]) if x in AUTO_PLATFORMS]
    if data.get("max_per_day") is not None:
        pol["max_per_day"] = max(1, min(int(data["max_per_day"]), 5))
    if data.get("min_quality") is not None:
        pol["min_quality"] = max(70, min(int(data["min_quality"]), 100))
    if mode == "policy":
        if not pol["platforms"]:
            raise CreatorError("Choose at least one platform the policy may approve for.")
        if not data.get("confirm"):
            raise CreatorError("Confirm the policy: tick that you authorise automatic approval within these limits.")
        pol["confirmed_at"], pol["confirmed_by"] = datetime.now(UTC).isoformat(), actor[:200]
    else:
        pol["confirmed_at"], pol["confirmed_by"] = "", ""
    p.publish_mode = mode
    p.policy = dumps({k: pol[k] for k in DEFAULT_POLICY})
    p.updated_at = datetime.now(UTC)
    db.commit()
    return policy_dict(p)


def _today_start(db: Session, user_id: str) -> datetime:
    from ..social import service as social

    offset = social.get_settings(db, user_id).utc_offset_minutes
    local = datetime.now(UTC) + timedelta(minutes=offset)
    return datetime(local.year, local.month, local.day, tzinfo=UTC) - timedelta(minutes=offset)


def evaluate(db: Session, pkg: CreatorPackage) -> dict:
    """Would the policy approve this package on its own? Every reason it would not is listed."""
    from ..social import service as social

    prof = studio.get_profile(db, pkg.user_id)
    pol = policy_dict(prof)
    reasons: list[str] = []
    if pol["mode"] != "policy":
        reasons.append("Publishing is set to ask before every upload.")
    elif not pol["active"]:
        reasons.append("The publishing policy has not been confirmed.")
    if social.publishing_paused(db, pkg.user_id):
        reasons.append("All publishing is stopped.")
    manual = (db.query(CreatorApproval).filter(CreatorApproval.user_id == pkg.user_id,
                                               CreatorApproval.decision == "approved",
                                               CreatorApproval.actor != POLICY_ACTOR).count())
    if not manual:
        reasons.append("The first publication always needs your own approval.")
    q = loads(pkg.quality, {}) or {}
    if q.get("status") == "fail" or (q.get("score") or 0) < pol["min_quality"]:
        reasons.append(f"Quality {q.get('score', 'unknown')}/100 is below the policy minimum of {pol['min_quality']}.")
    flags = package_sensitive(pkg)
    if flags:
        reasons.append("Sensitive content needs your fresh approval: "
                       + ", ".join(f"{f['label'].lower()} (“{f['match']}”)" for f in flags) + ".")
    today = (db.query(CreatorApproval).filter(CreatorApproval.user_id == pkg.user_id,
                                              CreatorApproval.actor == POLICY_ACTOR,
                                              CreatorApproval.decision == "approved",
                                              CreatorApproval.created_at >= _today_start(db, pkg.user_id)).count())
    if today >= pol["max_per_day"]:
        reasons.append(f"The policy's daily limit ({pol['max_per_day']}) is reached.")
    if not pol["platforms"]:
        reasons.append("The policy allows no platforms.")
    return {"auto": not reasons, "reasons": reasons, "sensitive": flags, "platforms": pol["platforms"]}


def auto_approve(db: Session, pkg: CreatorPackage) -> str | None:
    """Called by the pipeline when a package reaches waiting_for_approval. Under a confirmed policy it approves the
    package, approves its clean Social posts and schedules them in the next free slot on a connected account.
    Posts with risk flags or failing checks still wait for a person. Returns a log line, or None if not applied."""
    from ..social import rules
    from ..social import service as social
    from . import pipeline

    verdict = evaluate(db, pkg)
    if not verdict["auto"]:
        return None
    _, posts = pipeline.approve(db, pkg, verdict["platforms"], POLICY_ACTOR)
    notes = []
    for post in posts:
        plat = rules.PLATFORMS[post.platform]
        checks = social.run_checks(db, post)
        if not checks["ok"] or loads(post.risk_flags, []):
            social.submit_post(db, post, actor=POLICY_ACTOR)  # routes to a person
            notes.append(f"{plat.name}: waiting for you (checks or risk flags)")
            continue
        post.status, post.approved_by, post.approved_at = "approved", POLICY_ACTOR, datetime.now(UTC)
        db.commit()
        if plat.publish and post.account_id:
            try:
                social.schedule(db, post, None, actor=POLICY_ACTOR)
                notes.append(f"{plat.name}: scheduled for {iso(post.scheduled_at)}")
            except social.SocialError as exc:
                notes.append(f"{plat.name}: approved, not scheduled ({exc})")
        else:
            notes.append(f"{plat.name}: approved draft (" + ("upload it by hand" if not plat.publish
                                                              else "connect an account to schedule it") + ")")
    return "Approved under your publishing policy. " + "; ".join(notes) + "."


# ===================================================================== calendar
def _slot_days(cadence: int) -> list[int]:
    """Weekday offsets (0 = Monday) for `cadence` pieces a week, spread evenly; above 7 some days get two."""
    cadence = max(1, min(cadence, 14))
    return sorted(int(i * 7 / cadence) for i in range(cadence))


def calendar(db: Session, user_id: str, days: int = 28) -> dict:
    from ..social import rules
    from ..social import service as social

    days = max(7, min(days, 56))
    prof = studio.get_profile(db, user_id)
    cadence = prof.cadence if prof else 3
    s = social.get_settings(db, user_id)
    offset = timedelta(minutes=s.utc_offset_minutes)
    today = (datetime.now(UTC) + offset).date()
    plan = _slot_days(cadence)
    grid = {}
    for i in range(days):
        d = today + timedelta(days=i)
        grid[d.isoformat()] = {"date": d.isoformat(), "planned": plan.count(d.weekday()), "items": []}

    pkgs = db.query(CreatorPackage).filter(CreatorPackage.user_id == user_id).all()
    by_post = {pid: p for p in pkgs for pid in loads(p.post_ids, [])}
    posts = db.query(SocialPost).filter(SocialPost.id.in_(list(by_post))).all() if by_post else []
    placed = set()
    for post in posts:
        when = post.scheduled_at or post.published_at
        if when is None:
            continue
        when = when if when.tzinfo else when.replace(tzinfo=UTC)
        key = (when + offset).date().isoformat()
        if key in grid:
            pkg = by_post[post.id]
            grid[key]["items"].append({
                "kind": "post", "package_id": pkg.id, "post_id": post.id, "platform": post.platform,
                "platform_name": rules.PLATFORMS[post.platform].name, "status": post.status,
                "title": post.title, "time": (when + offset).strftime("%H:%M"), "url": post.post_url})
            placed.add(pkg.id)
    ready, producing = [], []
    for p in pkgs:
        d = studio.package_dict(db, p, full=False)
        if p.id in placed:
            continue
        if d["stage"] in {"waiting_for_approval", "approved", "needs_revision"}:
            ready.append(d)
        elif d["stage"] in pipeline_running():
            producing.append(d)
    week = [grid[k] for k in list(grid)[:7]]
    planned_week = sum(x["planned"] for x in week)
    filled_week = sum(1 for x in week for it in x["items"] if it["kind"] == "post")
    return {"cadence": cadence, "slot_weekdays": plan, "days": list(grid.values()), "ready": ready[:20],
            "producing": producing[:10], "week": {"planned": planned_week, "filled": filled_week,
                                                  "gap": max(0, planned_week - filled_week)},
            "utc_offset_minutes": s.utc_offset_minutes, "paused": s.publishing_paused}


def pipeline_running() -> set[str]:
    from .pipeline import RUNNING

    return RUNNING | {"paused"}


# ===================================================================== command center
def command_center(db: Session, user_id: str) -> dict:
    """The twenty dashboard sections of the agency brief, each mapped to where it lives here and its true state."""
    from ..social import rules
    from ..social import service as social

    st = studio.status()
    prof = studio.get_profile(db, user_id)
    pd = studio.profile_dict(prof)
    pol = policy_dict(prof)
    sset = social.get_settings(db, user_id)
    brand = social.brand_dict(social.get_brand(db, user_id))
    accounts = db.query(SocialAccount).filter(SocialAccount.user_id == user_id).all()
    live = [a for a in accounts if a.status not in {"disconnected", "expired"}]
    yt_api = next((x["connected"] for x in st["sources"] if x["id"] == "youtube_api"), False)
    llm = st["llm"]["available"]

    def sec(i, label, state, detail, view="creator", tab=None):
        return {"id": i, "label": label, "state": state, "detail": detail, "view": view, "tab": tab}

    sections = [
        sec("overview", "Overview", "ready", "Real counts from your packages, approvals and drafts.", tab="overview"),
        sec("creator", "AI Content Creator", "ready" if llm else "setup",
            "Research → brief → script → editor → media → QA agents." if llm else
            "Needs a language model: set LLM_PROVIDER on the server.", tab="pipeline"),
        sec("editor", "Video Editor", "partial" if st["video_render"] else "unavailable",
            ("FFmpeg renders a 1080p video and a 9:16 Short from your script, voice and subtitles. Editing your own "
             "footage on a timeline is not built yet.") if st["video_render"] else st["video_detail"],
            tab="pipeline"),
        sec("voice", "AI Voice Studio", "ready" if st["voice"] else "unavailable",
            "Neural voices for English, Hindi and Hinglish; the voice is set in Settings. Synthetic voice is "
            "labelled in your description." if st["voice"] else "edge-tts is not installed.", tab="settings"),
        sec("ideas", "Content Ideas", "ready", "Scored from real search and demand signals.", tab="opps"),
        sec("research", "Audience Research", "partial",
            "Search suggestions and Wikipedia demand. Age and demographics need YouTube Analytics, which is not "
            "connected.", tab="opps"),
        sec("youtube", "YouTube Optimization", "ready",
            "Titles, description, tags, chapters, hashtags and pinned comment for every package. Uploading to "
            "YouTube is manual.", tab="pipeline"),
        sec("accounts", "Social Media Accounts", "ready" if live else "setup",
            f"{len(live)} connected: " + ", ".join(sorted({rules.PLATFORMS[a.platform].name for a in live}))
            if live else "No account connected yet.", view="social-accounts"),
        sec("scheduler", "Publishing Scheduler", "stopped" if sset.publishing_paused else "ready",
            "All publishing is stopped." if sset.publishing_paused else
            "Approved posts go out in your posting slots on connected accounts.", tab="publishing"),
        sec("thumbnail", "Thumbnail Generator", "ready", "Brand-colored 1280×720 thumbnails per package.",
            tab="pipeline"),
        sec("seo", "SEO Analyzer", "ready", "Platform limits, keywords and title checks in every QA report.",
            tab="approvals"),
        sec("competitors", "Competitor Analysis", "ready" if yt_api else "setup",
            "Recent uploads per topic from the YouTube Data API." if yt_api else
            "Set YOUTUBE_API_KEY in backend/.env to measure competition.", tab="opps"),
        sec("analytics", "Audience Analytics", "partial" if live else "setup",
            "Only the numbers your connected platforms report. Nothing is estimated." if live else
            "Connect an account: analytics are never estimated.", view="social-analytics"),
        sec("calendar", "Content Calendar", "ready", f"{prof.cadence if prof else 3} pieces a week planned.",
            tab="calendar"),
        sec("brand", "Brand Customization", "ready",
            f"{brand.get('company') or 'Your brand'}: colors {brand['colors']['primary']} / "
            f"{brand['colors']['secondary']}.", view="social-settings"),
        sec("automation", "Automation Settings", "ready",
            "Automatic approval within a confirmed policy." if pol["active"] else "You approve every upload.",
            tab="publishing"),
        sec("security", "Security Center", "ready",
            "Versioned approvals, sensitive-topic gating, encrypted tokens and the publishing stop switch.",
            tab="publishing"),
        sec("notifications", "Notifications", "ready", "Ready-for-approval, failures and daily reports.",
            view="notifications"),
        sec("activity", "Activity History", "ready", "Every approval, rejection and publish is logged.",
            view="audit"),
        sec("reports", "Reports and Recommendations", "ready" if pd["daily"] else "partial",
            "Daily opportunity report is on." if pd["daily"] else "Daily report is off (Settings).", tab="opps"),
    ]
    return {"sections": sections, "setup_done": bool(prof and prof.setup_done), "policy": pol,
            "paused": sset.publishing_paused}


# ===================================================================== emergency stop + spoken status
def emergency_stop(db: Session, user_id: str, actor: str) -> dict:
    """STOP ALL AUTOMATIONS for content: publishing stops at once, the daily Social autopilot is switched off and
    every package being prepared pauses after its current step (resumable, nothing is lost)."""
    from ..social import service as social
    from . import pipeline

    social.set_publishing_paused(db, user_id, True, actor)
    s = social.get_settings(db, user_id)
    autopilot_was_on = s.autopilot_enabled
    if autopilot_was_on:
        s.autopilot_enabled = False
        db.commit()
    plan = social.video_plan(s)
    video_was_on = plan["enabled"]
    if video_was_on:
        s.video_plan = dumps({**plan, "enabled": False})
        db.commit()
    paused = []
    for p in db.query(CreatorPackage).filter(CreatorPackage.user_id == user_id,
                                             CreatorPackage.stage.in_(pipeline.RUNNING)).all():
        if pipeline.is_running(p.id):
            pipeline.pause(db, p)
            paused.append(p.topic)
    parts = ["Publishing is stopped"]
    if autopilot_was_on:
        parts.append("the daily Social autopilot is off")
    if video_was_on:
        parts.append("the daily video is off")
    parts.append(f"{len(paused)} package{'' if len(paused) == 1 else 's'} will pause after the current step"
                 if paused else "no packages were being prepared")
    summary = ", ".join(parts[:-1]) + " and " + parts[-1] + "."
    social.activity(db, user_id, "automations.stopped", f"Emergency stop by {actor}: {summary}", level="warn")
    return {"publishing_paused": True, "autopilot_stopped": autopilot_was_on, "paused_packages": paused,
            "summary": summary}


_STATUS = re.compile(
    r"\b(status of (?:my |the )?(?:content|videos?|packages?|tasks?|uploads?)|content status|"
    r"how many (?:tasks|packages|videos)(?: are)? (?:completed|done|ready|finished|left|running)|"
    r"(?:what(?:'s| is) )?(?:my )?content (?:progress|update)|where (?:is|are) my (?:video|videos|content))\b", re.I)


def spoken_status(db: Session, user_id: str) -> str:
    """A short, spoken summary built only from this account's real packages and settings."""
    from ..social import service as social
    from . import pipeline

    pkgs = db.query(CreatorPackage).filter(CreatorPackage.user_id == user_id).all()
    if not pkgs:
        return "You have no content packages yet. Say: prepare a YouTube tutorial on a topic, and I'll start one."
    for p in pkgs:
        pipeline.refresh_stale(db, p)
    stages = [studio.package_dict(db, p, full=False) for p in pkgs]
    running = [d for d in stages if d["stage"] in pipeline.RUNNING]
    count = lambda *names: sum(1 for d in stages if d["stage"] in names)  # noqa: E731
    out = [f"You have {len(pkgs)} content package{'' if len(pkgs) == 1 else 's'}."]
    for d in running[:3]:
        pr = d["progress"]
        out.append(f"“{d['title'] or d['topic']}” is {pr['percent']} percent done, now on {pr['current'].lower()}.")
    if len(running) > 3:
        out.append(f"{len(running) - 3} more are in production.")
    tallies = [(count("waiting_for_approval"), "waiting for your approval"), (count("needs_revision"),
               "needing revision"), (count("approved"), "approved"), (count("published"), "published"),
               (count("failed", "cancelled"), "stopped or failed")]
    said = [f"{n} {label}" for n, label in tallies if n]
    if said:
        out.append(", ".join(said) + ".")
    if social.publishing_paused(db, user_id):
        out.append("All publishing is currently stopped.")
    return " ".join(out)


def status_command(db: Session, user_id: str, text: str) -> dict | None:
    if not _STATUS.search(text or ""):
        return None
    return {"intent": "creator_status", "category": "app", "reply": spoken_status(db, user_id),
            "actions": [{"type": "navigate", "view": "creator", "tab": "pipeline"}], "sources": []}
